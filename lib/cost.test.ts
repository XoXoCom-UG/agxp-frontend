import { test } from "node:test";
import assert from "node:assert/strict";
import { costMicroUsd, usd, reserveMicroUsd, estimateInputTokens, addCall, usageMicroUsd, priceFor, TOOL_PRICES, WEB_SEARCH_RESERVE_TOKENS, type UsageTokens } from "./cost.ts";

test("a million tokens of each kind costs the list price", () => {
  assert.equal(costMicroUsd({ input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0 }), usd(2));
  assert.equal(costMicroUsd({ input: 0, output: 1e6, cacheRead: 0, cacheWrite: 0 }), usd(10));
  assert.equal(costMicroUsd({ input: 0, output: 0, cacheRead: 0, cacheWrite: 1e6 }), usd(2.5));
  assert.equal(costMicroUsd({ input: 0, output: 0, cacheRead: 1e6, cacheWrite: 0 }), usd(0.2));
});

test("cached input counts — it is most of the bill once caching is on", () => {
  // A late turn in a long interview: almost everything is a cache read.
  const turn = { input: 300, output: 900, cacheRead: 120_000, cacheWrite: 4_000 };
  const tokensOnly = turn.input * 2 + turn.output * 10;
  assert.ok(costMicroUsd(turn) > 3 * tokensOnly);
});

test("garbage from the API never lowers the total", () => {
  assert.equal(costMicroUsd({ input: -5, output: NaN, cacheRead: Infinity, cacheWrite: 0 }), 0);
});

test("a reservation is never below what the call can cost", () => {
  const input = estimateInputTokens({ chars: 30_000 });
  const reserved = reserveMicroUsd(input, 24_000);
  // The real call caches most of its input and rarely reaches the cap.
  const real = costMicroUsd({ input: 200, output: 3_000, cacheRead: 9_000, cacheWrite: 800 });
  assert.ok(reserved > real);
  assert.equal(reserveMicroUsd(0, 24_000), usd(0.24));
});

test("attachments raise the estimate, garbage does not lower it", () => {
  assert.ok(estimateInputTokens({ chars: 100, pdfBytes: 2_000_000 }) > estimateInputTokens({ chars: 100 }));
  assert.ok(estimateInputTokens({ chars: 100, images: 2 }) >= 3_200);
  assert.equal(estimateInputTokens({ chars: NaN, pdfBytes: -1, images: Infinity }), 0);
});

test("each call is priced at the model that served it", () => {
  // A prompt under 100K tokens, so Haiku's standard rates apply.
  const m = { input: 100_000, output: 1e6, cacheRead: 0, cacheWrite: 0 };
  assert.equal(costMicroUsd(m, "claude-haiku-5-5"), usd(0.51));
  assert.equal(costMicroUsd(m, "claude-sonnet-5-5"), usd(10.2));
  assert.equal(costMicroUsd({ input: 0, output: 0, cacheRead: 1e6, cacheWrite: 0 }, "claude-sonnet-5-5"), usd(0.1));
  // A dated id is the same model; an unknown one is priced at Sonnet 5.
  assert.equal(costMicroUsd(m, "claude-haiku-5-5-20261101"), usd(0.51));
  assert.equal(costMicroUsd(m, "claude-something-new"), usd(10.2));
  assert.equal(costMicroUsd(m, undefined), usd(10.2));
});

test("Haiku 5.5 costs more for a prompt over 100K tokens", () => {
  assert.equal(priceFor("claude-haiku-5-5", 100_000).input, 0.1);
  assert.equal(priceFor("claude-haiku-5-5", 100_001).input, 0.5);
});

test("collected usage keeps each call's own price", () => {
  const spent = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  addCall(spent, { input: 0, output: 1e6, cacheRead: 0, cacheWrite: 0 }, "claude-haiku-5-5");
  addCall(spent, { input: 0, output: 1e6, cacheRead: 0, cacheWrite: 0 }, "claude-sonnet-5-5");
  assert.equal(spent.output, 2e6);
  assert.equal(usageMicroUsd(spent), usd(10.5));
  // Usage collected without a model is still priced, at Sonnet 5.
  assert.equal(usageMicroUsd({ input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0 }), usd(2));
});

test("usage collected before a priced call keeps its Sonnet price", () => {
  const spent = { input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0 };
  addCall(spent, { input: 0, output: 1e6, cacheRead: 0, cacheWrite: 0 }, "claude-haiku-5-5");
  assert.equal(usageMicroUsd(spent), usd(2.5));
});

test("a web search costs a cent on top of its tokens", () => {
  assert.equal(TOOL_PRICES.webSearch, usd(0.01));
  const tokens = { input: 50_000, output: 2_000, cacheRead: 0, cacheWrite: 0 };
  assert.equal(costMicroUsd({ ...tokens, webSearches: 7 }, "claude-sonnet-5-5"), costMicroUsd(tokens, "claude-sonnet-5-5") + usd(0.07));
  // Garbage never lowers the total; half a search is not billed.
  assert.equal(costMicroUsd({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: -3 }), 0);
  assert.equal(costMicroUsd({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: 1.9 }), usd(0.01));
});

test("searches are counted and priced when calls are collected", () => {
  const spent: UsageTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  addCall(spent, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: 4 }, "claude-sonnet-5-5");
  addCall(spent, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: 2 }, "claude-sonnet-5-5");
  assert.equal(spent.webSearches, 6);
  assert.equal(usageMicroUsd(spent), usd(0.06));
});

test("a reservation covers every search it allows and what their results add", () => {
  const without = reserveMicroUsd(10_000, 8_000);
  const withSearches = reserveMicroUsd(10_000, 8_000, 5);
  assert.equal(withSearches - without, 5 * TOOL_PRICES.webSearch + 5 * WEB_SEARCH_RESERVE_TOKENS * 2);
  assert.equal(reserveMicroUsd(10_000, 8_000, -2), without);
});
