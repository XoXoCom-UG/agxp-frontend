import { test } from "node:test";
import assert from "node:assert/strict";
import { tourSeen, chatTourSeen, CHAT_TOUR_VERSION, TOUR_VERSION } from "./tour.ts";

test("never seen means never seen, whatever shape the nothing arrives in", () => {
  assert.equal(tourSeen(undefined, null), false);
  assert.equal(tourSeen(null, null), false);
  // A half-written or hand-edited value is not a version. It must read as
  // unseen rather than silently counting as seen — the tour is the one thing
  // a new account should not miss.
  assert.equal(tourSeen("yes", null), false);
  assert.equal(tourSeen({}, null), false);
  assert.equal(tourSeen(NaN, "nope"), false);
});

test("either side saying seen is enough", () => {
  // They disagree whenever a write failed, or a second machine is involved.
  assert.equal(tourSeen(TOUR_VERSION, null), true);
  assert.equal(tourSeen(undefined, String(TOUR_VERSION)), true);
  // Supabase hands metadata back as JSON, so the number may arrive as a
  // string. Both are the same answer.
  assert.equal(tourSeen(String(TOUR_VERSION), null), true);
});

test("a newer tour replays; a rolled-back one does not re-nag", () => {
  assert.equal(tourSeen(TOUR_VERSION - 1, null), false);
  assert.equal(tourSeen(null, String(TOUR_VERSION - 1)), false);
  // Someone who saw a LATER version has certainly seen this one.
  assert.equal(tourSeen(TOUR_VERSION + 5, null), true);
});

test("the chat walk has its own seen flag, independent of the big tour", () => {
  assert.equal(chatTourSeen(undefined, null), false);
  assert.equal(chatTourSeen(CHAT_TOUR_VERSION, null), true);
  assert.equal(chatTourSeen(undefined, String(CHAT_TOUR_VERSION)), true);
  // Having seen the big tour says nothing about the chat walk.
  assert.equal(chatTourSeen(TOUR_VERSION, String(TOUR_VERSION)), TOUR_VERSION >= CHAT_TOUR_VERSION);
  assert.equal(chatTourSeen("nope", "nope"), false);
});
