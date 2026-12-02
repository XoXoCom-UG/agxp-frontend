import { test } from "node:test";
import assert from "node:assert/strict";
import { QUICK_QUESTIONS, composeQuick, answeredCount } from "./quick-start.ts";
import { signalsOf, SIGNALS } from "./command-signals.ts";
import { DE } from "./i18n.ts";

test("the answers make a prompt: the project on top, one list line per answer", () => {
  assert.equal(
    composeQuick({ project: "An app for dog walkers", goal: "Grow sales", timeline: "Within 3 months" }),
    "An app for dog walkers\n- Goal: Grow sales\n- Timeline: Within 3 months",
  );
  assert.equal(composeQuick({}), "");
  assert.equal(composeQuick({ goal: "  " }), "");
});

test("every question answered tells the consultant all five things it asks first", () => {
  const all = Object.fromEntries(QUICK_QUESTIONS.map(q => [q.id, q.choices[0]]));
  const found = signalsOf(composeQuick(all));
  assert.deepEqual(SIGNALS.filter(id => !found[id]), []);
  assert.equal(answeredCount(all), QUICK_QUESTIONS.length);
});

test("the same holds for a German screen", () => {
  const say = (s: string) => DE[s] ?? s;
  const all = Object.fromEntries(QUICK_QUESTIONS.map(q => [q.id, say(q.choices[0])]));
  const found = signalsOf(composeQuick(all, say));
  assert.deepEqual(SIGNALS.filter(id => !found[id]), []);
});

test("every question, answer and label has its German", () => {
  const missing = QUICK_QUESTIONS.flatMap(q => [q.ask, q.label, ...q.choices]).filter(s => !(s in DE));
  assert.deepEqual(missing, []);
  assert.equal(new Set(QUICK_QUESTIONS.map(q => q.id)).size, QUICK_QUESTIONS.length);
});
