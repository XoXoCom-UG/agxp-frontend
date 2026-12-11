import { test } from "node:test";
import assert from "node:assert/strict";
import { callbackPathFromDeepLink, NATIVE_AUTH_CALLBACK } from "./native-callback.ts";

test("the sign-in deep link keeps its code", () => {
  assert.equal(
    callbackPathFromDeepLink(`${NATIVE_AUTH_CALLBACK}?code=abc-123`),
    "/auth/callback?code=abc-123",
  );
});

test("an error from Supabase is carried over", () => {
  assert.equal(
    callbackPathFromDeepLink(`${NATIVE_AUTH_CALLBACK}?error=access_denied&error_description=No+thanks`),
    "/auth/callback?error=access_denied&error_description=No+thanks",
  );
});

test("anything else in the query is dropped", () => {
  assert.equal(
    callbackPathFromDeepLink(`${NATIVE_AUTH_CALLBACK}?code=x&next=https://evil.example`),
    "/auth/callback?code=x",
  );
});

test("the bare callback still lands on the callback page", () => {
  assert.equal(callbackPathFromDeepLink(NATIVE_AUTH_CALLBACK), "/auth/callback");
});

test("other links are not ours", () => {
  assert.equal(callbackPathFromDeepLink("https://app.agentix-projects.com/auth/callback?code=x"), null);
  assert.equal(callbackPathFromDeepLink(`${NATIVE_AUTH_CALLBACK}evil?code=x`), null);
  assert.equal(callbackPathFromDeepLink("net.xoxocom.agentix://other?code=x"), null);
});
