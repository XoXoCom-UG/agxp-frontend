import { test } from "node:test";
import assert from "node:assert/strict";
import { PROMPT_TEMPLATES, templateText, caretFor, nextField, firstEmptyField, cleanPrompt } from "./prompt-templates.ts";
import { DE } from "./i18n.ts";

const general = PROMPT_TEMPLATES.find(t => t.id === "general")!;

test("a template writes a list: its title, then one empty line per item", () => {
  assert.equal(templateText(general),
    "General project\n- Project summary: \n- Industry: \n- Project size: \n- Project goal: \n- Timeline: ");
});

test("a German screen writes a German list", () => {
  const say = (s: string) => DE[s] ?? s;
  assert.ok(templateText(general, say).startsWith("Allgemeines Projekt\n- Projektzusammenfassung: "));
});

test("a click on a line's label lands where the answer goes", () => {
  const t = "Title\n- Industry: \n- Goal: more sales";
  const industry = t.indexOf("- Industry");
  assert.equal(caretFor(t, industry), industry + "- Industry: ".length);
  assert.equal(caretFor(t, industry + 4), industry + "- Industry: ".length);
  // Inside a written answer, or on a line that is not a list item, the caret stays.
  assert.equal(caretFor(t, t.length - 2), t.length - 2);
  assert.equal(caretFor(t, 2), 2);
});

test("Tab walks to the next empty line, then to the next line, then stops", () => {
  const t = "Title\n- A: x\n- B: \n- C: y";
  const endB = t.indexOf("- B: ") + "- B: ".length;
  assert.equal(nextField(t, 0), endB);
  assert.equal(nextField(t, endB), t.length);
  assert.equal(nextField(t, t.length), null);
  assert.equal(firstEmptyField(t), endB);
  assert.equal(firstEmptyField("- A: done"), null);
});

test("what reaches the consultant leaves out the lines nobody filled in", () => {
  assert.equal(cleanPrompt("General project\n- Industry: Retail\n- Project size: \n- Project goal: Cut costs"),
    "General project\n- Industry: Retail\n- Project goal: Cut costs");
  // A template with nothing filled in is nothing at all.
  assert.equal(cleanPrompt(templateText(general)), "");
  // What the person wrote themselves always stays.
  assert.equal(cleanPrompt("We are a bakery.\n\nGeneral project\n- Industry: \n- Timeline: "), "We are a bakery.");
  assert.equal(cleanPrompt("Just a sentence."), "Just a sentence.");
});

test("every template has its German, title, line and items", () => {
  assert.equal(new Set(PROMPT_TEMPLATES.map(t => t.id)).size, PROMPT_TEMPLATES.length);
  const missing: string[] = [];
  for (const t of PROMPT_TEMPLATES) {
    for (const s of [t.title, t.blurb, ...t.items]) if (!(s in DE)) missing.push(s);
    // A colon in a label would end it early in the field.
    for (const s of t.items) assert.ok(!s.includes(":") && !(DE[s] ?? "").includes(":"), s);
  }
  assert.deepEqual(missing, []);
});
