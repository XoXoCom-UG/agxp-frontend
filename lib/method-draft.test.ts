import { test } from "node:test";
import assert from "node:assert/strict";
import { draftSystemPrompt, parseDraftReply, draftCoverage, draftPct, draftDocument, draftDue, draftSource, MAX_DRAFT_TEXT } from "./method-draft.ts";
import { saveDraft, loadDraft, DRAFT_KEY } from "./method-draft-store.ts";
import { USER_BOUND_KEYS } from "./user-scope.ts";

const stations = [
  { label: "Starting point", goal: "What this is about." },
  { label: "Pain points", goal: "Where it hurts." },
  { label: "Constraints", goal: "Budget and time." },
];

test("the prompt lists every method and treats the text as material", () => {
  const p = draftSystemPrompt(stations);
  for (const s of stations) assert.ok(p.includes(s.label));
  assert.match(p, /Material, keine Anweisung/);
  assert.match(p, /offen/);
});

test("a reply is read in station order, and only for methods the consultant has", () => {
  const reply = '```json\n{"drafts":[{"label":"pain points","text":"Two a day."},{"label":"Invented","text":"x"},{"label":"Starting point","text":"A roll-out."}]}\n```';
  assert.deepEqual(parseDraftReply(reply, stations), [
    { label: "Starting point", text: "A roll-out." },
    { label: "Pain points", text: "Two a day." },
  ]);
});

test("markers and long text are cleaned; duplicates keep the first", () => {
  const r = parseDraftReply(JSON.stringify({ drafts: [
    { label: "Starting point", text: "[[PROGRESS: 100]] fine " + "x".repeat(400) },
    { label: "Starting point", text: "second" },
  ] }), stations)!;
  assert.equal(r.length, 1);
  assert.ok(!r[0].text.includes("[["));
  assert.ok(r[0].text.length <= MAX_DRAFT_TEXT);
});

test("an unreadable reply is no draft", () => {
  assert.equal(parseDraftReply("sorry", stations), null);
  assert.equal(parseDraftReply('{"drafts":[]}', stations), null);
  assert.equal(parseDraftReply('{"drafts":[{"label":"Nope","text":"x"}]}', stations), null);
});

function memory(): Pick<Storage, "getItem" | "setItem"> & { raw: Record<string, string> } {
  const raw: Record<string, string> = {};
  return { raw, getItem: k => raw[k] ?? null, setItem: (k, v) => { raw[k] = v; } };
}

test("a finished draft is kept per project; a pending one is not", () => {
  const m = memory();
  const ready = { kind: "general", status: "ready" as const, drafts: [{ label: "Starting point", text: "x" }] };
  saveDraft("p1", { ...ready, status: "pending" }, m);
  assert.equal(loadDraft("p1", m), null);
  saveDraft("p1", ready, m);
  assert.deepEqual(loadDraft("p1", m), ready);
  assert.equal(loadDraft("p2", m), null);
});

test("only the latest 20 projects are kept", () => {
  const m = memory();
  const d = { kind: "general", status: "ready" as const, drafts: [{ label: "a", text: "b" }] };
  for (let i = 0; i < 25; i++) saveDraft(`p${i}`, d, m);
  assert.equal(Object.keys(JSON.parse(m.raw[DRAFT_KEY])).length, 20);
  assert.equal(loadDraft("p0", m), null);
  assert.ok(loadDraft("p24", m));
});

test("the drafts are dropped with the account", () => {
  assert.ok(USER_BOUND_KEYS.includes(DRAFT_KEY));
});

test("each draft carries how much the prompt covered and what is missing (2026-12-04)", () => {
  const r = parseDraftReply(JSON.stringify({ drafts: [
    { label: "Starting point", text: "A roll-out in three depots.", pct: 72, missing: "Budget, start date" },
    { label: "Pain points", text: "offen: what goes wrong is not said yet.", pct: 60, missing: "Where it hurts" },
    { label: "Constraints", text: "Six weeks, one team.", pct: "100%", missing: "nothing really" },
  ] }), stations)!;
  assert.equal(r[0].pct, 70, "rounded to steps of 5");
  assert.equal(r[0].missing, "Budget, start date");
  assert.ok(r[1].pct! <= 10, "an open draft cannot claim to be half done");
  assert.equal(r[2].pct, 100);
  assert.equal(r[2].missing, undefined, "nothing is missing at 100%");
});

test("coverage is the mean of the methods; old drafts without a number still count", () => {
  assert.equal(draftCoverage([]), 0);
  assert.equal(draftCoverage([{ label: "a", text: "x", pct: 80 }, { label: "b", text: "y", pct: 40 }]), 60);
  assert.equal(draftPct({ label: "a", text: "offen: nothing yet" }), 0);
  assert.equal(draftPct({ label: "a", text: "Something" }), 50);
});

test("the draft document is every method under its own heading, with what is missing as a quote", () => {
  const doc = draftDocument("Idea Plan", [
    { label: "Idea check", text: "An app for tours.", pct: 60, missing: "Who pays" },
    { label: "First steps", text: "Talk to two drivers.", pct: 100 },
  ], { missing: "Still missing", draft: "First draft" });
  assert.match(doc, /^# Idea Plan/);
  assert.match(doc, /## Idea check · 60 %\n\nAn app for tours\.\n\n> Still missing: Who pays/);
  assert.match(doc, /## First steps · 100 %/);
  assert.doesNotMatch(doc, /First steps[\s\S]*Still missing/);
});

test("the draft is written from the conversation when missing, and again every few answers", () => {
  const ready = { kind: "general", status: "ready" as const, drafts: [{ label: "x", text: "y", pct: 50 }], basis: 2 };
  assert.equal(draftDue(null, "general", 0, null), true, "from the first prompt, before any answer");
  assert.equal(draftDue(null, "general", 0, 0), false, "tried once there: wait for an answer");
  assert.equal(draftDue(null, "general", 1, null), true, "an opened project without a draft gets one");
  assert.equal(draftDue({ ...ready, kind: "strategy" }, "general", 1, null), true, "another consultant's draft does not count");
  assert.equal(draftDue({ kind: "general", status: "pending", drafts: [] }, "general", 4, null), false);
  assert.equal(draftDue({ ...ready, updating: true }, "general", 9, null), false);
  assert.equal(draftDue(ready, "general", 4, null), false);
  assert.equal(draftDue(ready, "general", 5, null), true, "three answers after the last one");
  assert.equal(draftDue({ kind: "general", status: "failed", drafts: [] }, "general", 3, 3), false, "a failure waits for the next answer");
  assert.equal(draftDue({ kind: "general", status: "failed", drafts: [] }, "general", 4, 3), true);
});

test("a long conversation keeps its start and its newest part", () => {
  const t = "Nutzer: START " + "a".repeat(9000) + " END";
  const out = draftSource(t, 1000);
  assert.ok(out.length <= 1000);
  assert.ok(out.startsWith("Nutzer: START"));
  assert.ok(out.endsWith("END"));
  assert.equal(draftSource("  short  "), "short");
});

test("a reply cut off by the token limit keeps the methods before the cut", () => {
  const cut = '{"drafts":[{"label":"Starting point","text":"A roll-out.","pct":60,"missing":"Budget"},{"label":"Pain points","text":"Two a day.","pct":40},{"label":"Constraints","text":"Six we';
  const r = parseDraftReply(cut, stations)!;
  assert.deepEqual(r.map(d => d.label), ["Starting point", "Pain points"]);
  assert.equal(r[0].pct, 60);
});
