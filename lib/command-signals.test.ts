import { test } from "node:test";
import assert from "node:assert/strict";
import { signalsOf, nextMissing, SIGNALS } from "./command-signals.ts";
import { SUCCESS_EXAMPLES } from "./success-examples.ts";
import { DE } from "./i18n.ts";

test("an empty command says nothing, and the goal is asked for first", () => {
  const found = signalsOf("   ");
  assert.ok(SIGNALS.every(id => !found[id]));
  assert.equal(nextMissing(found), "goal");
});

test("a full English command is read on all five", () => {
  const found = signalsOf("We are 12 people in sales and still write offers by hand. We want an AI tool to cut costs by March.");
  assert.deepEqual(found, { goal: true, people: true, timeline: true, today: true, scale: true });
  assert.equal(nextMissing(found), null);
});

test("German is read too", () => {
  const found = signalsOf("Wir sind 8 Mitarbeiter und machen das heute manuell. Wir wollen bis Juni automatisieren.");
  assert.deepEqual(found, { goal: true, people: true, timeline: true, today: true, scale: true });
});

test("a short idea is missing the right things, in order", () => {
  const found = signalsOf("I want an app for dog walkers.");
  assert.equal(found.goal, true);
  assert.equal(nextMissing(found), "people");
  assert.equal(found.timeline, false);
});

test("every Success Example is a model command: all five, in both languages", () => {
  for (const x of SUCCESS_EXAMPLES) {
    const found = signalsOf(x.prompt);
    const n = SIGNALS.filter(id => found[id]).length;
    assert.equal(n, SIGNALS.length, `${x.id}: only ${n}`);
    const de = signalsOf(DE[x.prompt]);
    assert.equal(SIGNALS.filter(id => de[id]).length, SIGNALS.length, `${x.id} (German)`);
  }
});
