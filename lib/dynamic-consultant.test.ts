import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyContext, type ProjectContext } from "./project-context.ts";
import { consultantPlanPrompt, contextBlock, createConsultant, runnableRuns } from "./dynamic-consultant.ts";
import { baseConsultantPrompt, dynamicSystemPrompt, systemPrompt } from "./agent-prompt.ts";
import { METHOD_REGISTRY } from "./method-registry.ts";
import { cleanUpstream, methodModulePrompt, moduleRefusal, runnableMethod, upstreamForPrompt } from "./method-modules.ts";
import { parseMarkers } from "./message-markers.ts";

const ctx: ProjectContext = {
  ...emptyContext({ text: "Termin-App für Physios", source: "description" }),
  primaryGoal: "Termin-App verkaufen",
  projectStage: "idea",
  stageBasis: "stated",
  targetMarkets: ["Österreich"],
  knownFacts: [{ statement: "Team aus zwei Personen", field: "team", quote: "zu zweit" }],
  assumptions: [{ statement: "Zielgruppe sind Praxen", basis: "Physios", confidence: "medium" }],
};
const sel = (methodId: string) => ({ methodId, priority: "essential" as const, reason: "weil", supportedDecision: "ob", expectedValue: "v" });

const consultant = createConsultant({
  basePrompt: baseConsultantPrompt("Alex"),
  projectContext: ctx,
  consultingFocus: ["Ob sich die App verkaufen lässt"],
  availableMethods: [sel("competitor-benchmark"), sel("made-up"), sel("lean-canvas")],
  projectId: "p1",
  methodResults: [{ methodId: "lean-canvas", status: "completed", summary: "Kunden: Praxen" }],
});

test("the consultant gets only registry methods, and no research while it is on hold", () => {
  assert.deepEqual(consultant.availableMethods.map(m => m.id), ["competitor-benchmark", "lean-canvas"]);
  assert.deepEqual(consultant.capabilities, ["run-method"]);
  assert.equal(consultant.projectId, "p1");
});

test("its prompt carries the plan but never a method's full instructions", () => {
  const p = dynamicSystemPrompt(consultant, [], undefined);
  assert.ok(p.includes("competitor-benchmark — Competitor Benchmark"));
  assert.ok(p.includes("[Stand: fertig — Kunden: Praxen]"));
  for (const m of [METHOD_REGISTRY["Competitor Benchmark"], METHOD_REGISTRY["Lean Canvas"]]) {
    assert.ok(!p.includes(m.sections[0].must), `${m.name}'s section instructions are in the consultant prompt`);
    assert.ok(!p.includes(m.stations[0].goal), `${m.name}'s station instructions are in the consultant prompt`);
  }
  assert.ok(!p.includes("KI-Transformation Consultant"), "no consultant type");
  assert.ok(p.length < systemPrompt("consultant", "Alex", [], undefined, null, "strategy").length, "smaller than a typed prompt");
});

test("facts and assumptions are kept apart in the context block", () => {
  const b = contextBlock(ctx);
  assert.match(b, /Vom Nutzer gesagt:\n- Team aus zwei Personen/);
  assert.match(b, /Nur angenommen, nicht bestätigt[^\n]*\n- Zielgruppe sind Praxen \(medium\)/);
  assert.match(b, /Phase: idea \(vom Nutzer gesagt\)/);
});

test("the plan is a start, not a fence: any enabled registry method may be run", () => {
  const p = consultantPlanPrompt(consultant);
  assert.match(p, /\[\[RUN: method-id\]\]/);
  assert.match(p, /Der Plan ist der Anfang, keine Grenze/);
  assert.deepEqual(runnableRuns(["swot", "made-up", "lean-canvas"], consultant), ["swot", "lean-canvas"]);
});

test("[[RUN:]] is read from a reply and hidden from its text", () => {
  const m = parseMarkers("Ich lasse das laufen.\n[[RUN: competitor-benchmark]]\n[[RUN: SWOT]]\n[[RUN: bad id!]]");
  assert.deepEqual(m.runs, ["competitor-benchmark", "swot"]);
  assert.equal(m.text, "Ich lasse das laufen.");
});

test("a method module runs on its own instructions and its own sections only", () => {
  const m = runnableMethod("competitor-benchmark")!;
  const p = methodModulePrompt(m);
  assert.ok(p.includes(m.sections[0].must));
  assert.ok(p.includes("## Wettbewerber-Benchmark"));
  assert.ok(!p.includes("## Lean Canvas"));
  assert.match(p, /\[\[STATUS: NN/);
  assert.equal(runnableMethod("Competitor Benchmark"), null, "only ids");
  assert.equal(runnableMethod("made-up"), null);
});

test("a module is refused only for a stage the user stated", () => {
  const ship = runnableMethod("weekly-ship-log")!;
  assert.match(moduleRefusal(ship, { projectStage: "idea", stageBasis: "stated" })!, /build phase/);
  assert.equal(moduleRefusal(ship, { projectStage: "idea", stageBasis: "inferred" }), null);
  assert.equal(moduleRefusal(ship, { projectStage: "launch", stageBasis: "stated" }), null);
  assert.equal(moduleRefusal(ship, undefined), null);
});

test("upstream results are only those the method builds on", () => {
  const mvp = runnableMethod("mvp-scope-moscow")!;
  const up = cleanUpstream(mvp, [{ methodId: "personas", text: "Anna, 34" }, { methodId: "swot", text: "x" }, "junk"]);
  assert.deepEqual(up, [{ methodId: "personas", text: "Anna, 34" }]);
  assert.match(upstreamForPrompt(up), /### Personas\nAnna, 34/);
  assert.equal(upstreamForPrompt([]), "");
});
