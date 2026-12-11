import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyContext, type ProjectContext } from "./project-context.ts";
import { filterMethods } from "./method-filter.ts";
import type { ConsultingPlan } from "./consulting-planner.ts";
import { MAX_PLAN_ATTEMPTS, correctionPrompt, planWithValidation, repairPlan, validatePlan, type PlannerCall } from "./plan-validation.ts";

const ctx: ProjectContext = {
  ...emptyContext({ text: "Ich will eine Termin-App für Physios verkaufen. Ich habe nur die Idee.", source: "description" }),
  primaryGoal: "Termin-App verkaufen",
  projectStage: "idea",
  stageBasis: "stated",
  situations: [{ id: "sell", basis: "stated" }],
};
const filtered = filterMethods(ctx);
const sel = (methodId: string, priority = "essential", over: Record<string, string> = {}) =>
  ({ methodId, priority, reason: "r", supportedDecision: "d", expectedValue: "v", ...over }) as ConsultingPlan["selectedMethods"][number];
const good: ConsultingPlan = {
  consultingFocus: ["Verkauf"],
  selectedMethods: [sel("competitor-benchmark"), sel("lean-canvas"), sel("personas", "supporting")],
  suggestedMethods: [{ methodId: "swot", reason: "r" }],
  deferredMethods: [{ methodId: "mvp-scope-moscow", reason: "later" }],
  missingInformation: [{ field: "Preis", question: "Was kostet es?", affectedMethods: ["lean-canvas"] }],
};
const codes = (p: ConsultingPlan) => validatePlan(p, filtered).issues.filter(i => i.severity === "error").map(i => i.code);

test("a good plan is valid", () => {
  const v = validatePlan(good, filtered);
  assert.equal(v.valid, true, JSON.stringify(v.issues));
});

test("each rule finds its problem", () => {
  assert.deepEqual(codes({ ...good, selectedMethods: [...good.selectedMethods, sel("made-up")] }), ["unknown-method"]);
  assert.deepEqual(codes({ ...good, selectedMethods: [...good.selectedMethods, sel("Competitor Benchmark")] }), ["unknown-method"], "a name is not an id");
  assert.deepEqual(codes({ ...good, selectedMethods: [...good.selectedMethods, sel("weekly-ship-log")] }), ["not-eligible"], "hard-incompatible");
  assert.deepEqual(codes({ ...good, selectedMethods: [...good.selectedMethods, sel("personas")] }), ["duplicate"]);
  assert.deepEqual(codes({ ...good, suggestedMethods: [{ methodId: "personas", reason: "r" }] }), ["duplicate"], "selected and suggested at once");
  assert.deepEqual(codes({ ...good, selectedMethods: [sel("swot", "urgent")] , suggestedMethods: [] }), ["bad-priority"]);
  assert.deepEqual(codes({ ...good, selectedMethods: [sel("swot", "essential", { reason: " " })], suggestedMethods: [] }), ["empty-field"]);
  assert.deepEqual(codes({ ...good, selectedMethods: [] }), ["no-selection"]);
});

test("permissions are respected", () => {
  const limited = filterMethods(ctx, { allowed: m => m.id !== "lean-canvas" });
  const v = validatePlan(good, limited);
  assert.equal(v.valid, false);
  assert.match(v.issues.find(i => i.methodId === "lean-canvas")!.message, /plan/);
});

test("warnings do not make a plan invalid: the Lexicon, no essential, an unplanned dependency", () => {
  const p: ConsultingPlan = { ...good, selectedMethods: [sel("lexicon"), sel("mvp-scope-moscow", "supporting")], suggestedMethods: [], deferredMethods: [] };
  const v = validatePlan(p, filtered);
  assert.equal(v.valid, true, JSON.stringify(v.issues));
  const warn = v.issues.map(i => i.code).sort();
  assert.deepEqual(warn, ["always-included", "dependency-not-planned", "no-essential"]);
});

test("repair removes faulty entries and keeps the rest", () => {
  const bad: ConsultingPlan = { ...good, selectedMethods: [sel("made-up"), sel("weekly-ship-log"), sel("swot", "supporting"), sel("swot")] , suggestedMethods: [{ methodId: "swot", reason: "x" }] };
  const fixed = repairPlan(bad, filtered)!;
  assert.deepEqual(fixed.selectedMethods.map(s => [s.methodId, s.priority]), [["swot", "essential"]]);
  assert.deepEqual(fixed.suggestedMethods, []);
  assert.ok(validatePlan(fixed, filtered).valid);
  assert.equal(repairPlan({ ...good, selectedMethods: [sel("made-up")] }, filtered), null);
});

/** A planner that answers from a script, and remembers what it was asked. */
function scripted(replies: (string | null)[]) {
  const asked: Parameters<PlannerCall>[0][] = [];
  const call: PlannerCall = async correction => { asked.push(correction); return replies.shift() ?? null; };
  return { call, asked };
}

test("a valid first answer is 'valid' after one call", async () => {
  const s = scripted([JSON.stringify(good)]);
  const p = await planWithValidation(s.call, ctx, filtered);
  assert.equal(p.validation.status, "valid");
  assert.equal(p.validation.attempts, 1);
  assert.deepEqual(s.asked, [null]);
});

test("an invalid answer is retried once with its problems, and a good retry is 'corrected'", async () => {
  const bad = JSON.stringify({ ...good, selectedMethods: [...good.selectedMethods, sel("weekly-ship-log")] });
  const s = scripted([bad, JSON.stringify(good)]);
  const p = await planWithValidation(s.call, ctx, filtered);
  assert.equal(p.validation.status, "corrected");
  assert.equal(s.asked.length, 2);
  assert.equal(s.asked[1]!.previousReply, bad);
  assert.match(s.asked[1]!.prompt, /weekly-ship-log/);
  assert.ok(p.validation.issues.some(i => i.code === "not-eligible"), "the rejected attempt's issue is kept");
});

test("still invalid after the retries: repaired, never 'valid'", async () => {
  const bad = JSON.stringify({ ...good, selectedMethods: [...good.selectedMethods, sel("made-up")] });
  const s = scripted([bad, bad, bad]);
  const p = await planWithValidation(s.call, ctx, filtered);
  assert.equal(s.asked.length, MAX_PLAN_ATTEMPTS, "bounded");
  assert.equal(p.validation.status, "repaired");
  assert.ok(!p.selectedMethods.some(x => x.methodId === "made-up"));
});

test("nothing usable, a broken reply or a failed call: the rules' plan, marked fallback", async () => {
  for (const replies of [["not json", "still not json"], [null], [JSON.stringify({ ...good, selectedMethods: [sel("made-up")] }), null]]) {
    const p = await planWithValidation(scripted(replies).call, ctx, filtered);
    assert.equal(p.validation.status, "fallback");
    assert.ok(p.selectedMethods.length > 0);
    assert.ok(validatePlan(p, filtered).valid);
  }
});

test("the correction names every error and asks for the whole plan again", () => {
  const v = validatePlan({ ...good, selectedMethods: [sel("made-up")] }, filtered);
  const c = correctionPrompt(v.issues);
  assert.match(c, /made-up/);
  assert.match(c, /complete corrected plan/);
});
