/**
 * cost.ts — what a request cost, in money rather than tokens.
 *
 * Limits used to be counted in "tokens in + out". With prompt caching on, most
 * of the input arrives as cache reads and cache writes, which the API reports
 * in separate fields — so the counter missed most of what we were billed for
 * and the ceiling almost never bit. Money is also the unit the budget was set
 * in (Patryk, 2026-10-16: 3,000–5,000 € a month, and it has to be watertight).
 *
 * Every call is priced at the rates of the model that served it (Ana,
 * 2026-12-11: the job costs showed Haiku calls at Sonnet prices). A call whose
 * model is unknown is priced at Claude Sonnet 5's rates, the highest of the
 * models the app uses — over-counting is the safe direction for a cap. The
 * reservation before a call (reserveMicroUsd) stays at Sonnet's rates: it is
 * the worst case, replaced by the real cost when the call is settled.
 *
 * Kept in millionths of a dollar so it stays an integer all the way into a
 * bigint column — no float rounding drift across millions of additions.
 */

/** USD per million tokens. */
export interface Price {
  input: number;
  output: number;
  /** 5-minute cache write: 1.25× input. */
  cacheWrite: number;
  /** Cache read: 0.1× input. */
  cacheRead: number;
}

/** Claude Sonnet 5 (checked 2026-10-17): the default for a model not listed. */
export const PRICE_PER_MTOK: Price = { input: 2.0, output: 10.0, cacheWrite: 2.5, cacheRead: 0.2 };

/** Checked 2026-12-11 against the model table of the Claude API reference. */
export const MODEL_PRICES: Record<string, Price> = {
  "claude-sonnet-5": PRICE_PER_MTOK,
  "claude-sonnet-5-5": { input: 2.0, output: 10.0, cacheWrite: 2.5, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
};

/**
 * Server tools, in micro-USD per use, beside the model prices so there is one
 * place to change them. Web search: $10 per 1,000 searches on the Claude API
 * (checked 2026-12-17 against the web search tool page), on top of the tokens
 * its results add to the input; a search that fails is not billed, and the
 * dynamic filtering of web_search_20260318 costs nothing beyond its tokens.
 */
export const TOOL_PRICES = {
  webSearch: 10_000,
} as const;

/**
 * What the results of one search add to the input at most, for the reserve
 * only: dynamic filtering keeps far less, a raw result page rarely more.
 */
export const WEB_SEARCH_RESERVE_TOKENS = 20_000;

/** Claude Haiku 5.5 costs five times as much for a prompt over 100K tokens. */
const HAIKU_LONG: Price = { input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05 };
const HAIKU_LONG_FROM = 100_000;

/** The rates one call is billed at. An unknown or missing model gets Sonnet 5's. */
export function priceFor(model: string | null | undefined, promptTokens = 0): Price {
  const id = (model ?? "").replace(/-\d{8}$/, "");
  if (id === "claude-haiku-5-5" && promptTokens > HAIKU_LONG_FROM) return HAIKU_LONG;
  return MODEL_PRICES[id] ?? PRICE_PER_MTOK;
}

export interface UsageTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** usage.server_tool_use.web_search_requests; absent where no search can run. */
  webSearches?: number;
  /**
   * What these tokens cost, each call priced at its own model (addCall).
   * Absent: they are priced at Sonnet 5's rates.
   */
  microUsd?: number;
}

/**
 * Cost in micro-USD of tokens from one model (Sonnet 5 when none is named).
 * A price per million tokens times a token count is already micro-dollars,
 * so no conversion factor is needed.
 */
export function costMicroUsd(t: UsageTokens, model?: string | null): number {
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  const p = priceFor(model, n(t.input) + n(t.cacheRead) + n(t.cacheWrite));
  return Math.ceil(
    n(t.input) * p.input +
    n(t.output) * p.output +
    n(t.cacheWrite) * p.cacheWrite +
    n(t.cacheRead) * p.cacheRead +
    Math.floor(n(t.webSearches ?? 0)) * TOOL_PRICES.webSearch,
  );
}

/** What collected usage cost: its calls' own prices when it has them. */
export function usageMicroUsd(t: UsageTokens): number {
  return t.microUsd !== undefined && Number.isFinite(t.microUsd) ? Math.max(0, Math.ceil(t.microUsd)) : costMicroUsd(t);
}

/** Adds one call's tokens to what was collected, priced at the model that served it. */
export function addCall(spent: UsageTokens, call: UsageTokens, model: string | null | undefined): void {
  const before = usageMicroUsd(spent);
  spent.input += call.input;
  spent.output += call.output;
  spent.cacheRead += call.cacheRead;
  spent.cacheWrite += call.cacheWrite;
  if (call.webSearches) spent.webSearches = (spent.webSearches ?? 0) + call.webSearches;
  spent.microUsd = before + costMicroUsd(call, model);
}

export const usd = (dollars: number) => Math.round(dollars * 1_000_000);

/**
 * What a call is reserved at before it runs (begin_ai_call, migration 0021):
 * the worst case, so parallel calls cannot all start from the same "spent".
 *
 * Input is priced as if nothing were cached and output as if the cap were
 * reached — both over-count, which is the safe direction. The real cost
 * replaces this the moment the call is settled.
 */
export function reserveMicroUsd(inputTokens: number, maxOutputTokens: number, maxSearches = 0): number {
  // A call that may search also reserves every search it may make, and the
  // tokens their results can add to its input.
  const searches = Number.isFinite(maxSearches) && maxSearches > 0 ? Math.floor(maxSearches) : 0;
  return costMicroUsd({
    input: inputTokens + searches * WEB_SEARCH_RESERVE_TOKENS,
    output: maxOutputTokens,
    cacheRead: 0,
    cacheWrite: 0,
    webSearches: searches,
  });
}

/** A rough upper estimate of tokens, from what the request carries. */
export interface InputSize {
  /** Characters of text: system prompt, messages, inlined files. */
  chars: number;
  /** Raw bytes of attached PDFs. */
  pdfBytes?: number;
  /** How many images are attached. */
  images?: number;
}

/**
 * Text: about three characters a token, fewer for German compounds, so /3 is
 * already generous. PDFs: Claude reads each page as text plus an image, a few
 * thousand tokens a page; a page is rarely under 30 KB, so a token per 10
 * bytes stays above that. Images: the API caps one at about 1,600 tokens.
 */
export function estimateInputTokens(s: InputSize): number {
  const n = (v: number | undefined) => (Number.isFinite(v) && (v as number) > 0 ? (v as number) : 0);
  return Math.ceil(n(s.chars) / 3 + n(s.pdfBytes) / 10 + n(s.images) * 1_600);
}
