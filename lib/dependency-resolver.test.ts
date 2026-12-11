import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveExecution, waveOrder, describeExecution } from "./dependency-resolver.ts";

test("SWOT waits for competitor and market research, not for the Competitor Benchmark document", () => {
  const plan = resolveExecution([{ methodId: "swot", priority: "essential" }], null);
  const swot = plan.nodes.find(n => n.id === "method:swot")!;
  assert.deepEqual(swot.dependsOn.sort(), ["research:competitors", "research:market"]);
  assert.ok(!plan.nodes.some(n => n.id === "method:competitor-benchmark"));
  assert.deepEqual(plan.waves, [["research:competitors", "research:market"], ["method:swot"]]);
});

test("one tools search feeds ADR, TCO and Vendor Lock-in, which then run in parallel", () => {
  const plan = resolveExecution([
    { methodId: "tech-stack-decisions-adr", priority: "essential" },
    { methodId: "cost-model-tco", priority: "essential" },
    { methodId: "vendor-lock-in-check", priority: "supporting" },
  ], null);
  assert.equal(plan.nodes.filter(n => n.kind === "research").length, 1);
  assert.deepEqual(plan.waves[0], ["research:tools"]);
  assert.deepEqual(plan.waves[1], ["method:tech-stack-decisions-adr", "method:cost-model-tco", "method:vendor-lock-in-check"]);
  assert.deepEqual(plan.errors, []);
});

test("methods that need nothing run in the first wave, beside the research: early results", () => {
  const plan = resolveExecution([
    { methodId: "competitor-benchmark", priority: "essential" },
    { methodId: "smart-goals", priority: "supporting" },
  ], null);
  // The research is essential (an essential method needs it), the early result supporting: research first.
  assert.deepEqual(plan.waves[0], ["research:competitors", "method:smart-goals"]);
  assert.deepEqual(plan.earlyResults, ["smart-goals"]);
});

test("essential work comes first within a wave", () => {
  const plan = resolveExecution([
    { methodId: "smart-goals", priority: "supporting" },
    { methodId: "pre-mortem", priority: "essential" },
  ], null);
  assert.deepEqual(plan.waves[0], ["method:pre-mortem", "method:smart-goals"]);
});

test("an output dependency orders the methods when both are planned, and is noted when it is not", () => {
  const both = resolveExecution([
    { methodId: "mvp-scope-moscow", priority: "essential" },
    { methodId: "personas", priority: "supporting" },
  ], null);
  const mvp = both.nodes.find(n => n.id === "method:mvp-scope-moscow")!;
  assert.ok(mvp.dependsOn.includes("method:personas"));
  assert.deepEqual(mvp.outputs, [{ methodId: "personas", status: "planned" }]);
  assert.ok(both.waves.findIndex(w => w.includes("method:personas")) < both.waves.findIndex(w => w.includes("method:mvp-scope-moscow")));

  const alone = resolveExecution([{ methodId: "mvp-scope-moscow", priority: "essential" }], null);
  assert.deepEqual(alone.nodes[0].outputs, [{ methodId: "personas", status: "not-planned" }]);
  assert.deepEqual(alone.nodes[0].dependsOn, []);
});

test("what the project already has is satisfied: no node, no wait", () => {
  const plan = resolveExecution(
    [{ methodId: "swot", priority: "essential" }, { methodId: "mvp-scope-moscow", priority: "essential" }],
    null,
    { research: ["competitors", "market"], methods: ["personas"] },
  );
  assert.ok(!plan.nodes.some(n => n.kind === "research"));
  const swot = plan.nodes.find(n => n.id === "method:swot")!;
  assert.deepEqual(swot.research!.satisfied.sort(), ["competitors", "market"]);
  assert.deepEqual(plan.nodes.find(n => n.id === "method:mvp-scope-moscow")!.outputs, [{ methodId: "personas", status: "satisfied" }]);
  assert.deepEqual(plan.waves.length, 1);
});

test("optional research is waited for only when another method starts it", () => {
  const without = resolveExecution([{ methodId: "risk-register", priority: "essential" }], null);
  assert.deepEqual(without.nodes.find(n => n.id === "method:risk-register")!.dependsOn, []);
  const withIt = resolveExecution([{ methodId: "risk-register", priority: "essential" }, { methodId: "compliance-check", priority: "essential" }], null);
  assert.deepEqual(withIt.nodes.find(n => n.id === "method:risk-register")!.dependsOn, ["research:regulation"]);
});

test("user information: required and optional, given and missing, never a wait", () => {
  const plan = resolveExecution([{ methodId: "competitor-benchmark", priority: "essential" }], { providedInputs: ["idea", "market"] });
  const n = plan.nodes.find(x => x.id === "method:competitor-benchmark")!;
  assert.deepEqual(n.inputs!.missingRequired, ["audience"]);
  assert.deepEqual(n.inputs!.missingOptional, ["problem", "known-competitors"]);
  assert.deepEqual(n.dependsOn, ["research:competitors"]);
});

test("an unknown method and a cycle are reported", () => {
  assert.match(resolveExecution([{ methodId: "made-up", priority: "essential" }], null).errors[0], /unknown method/);
  const { waves, cycle } = waveOrder([
    { id: "a", dependsOn: ["b"], priority: "essential", kind: "method", independent: false },
    { id: "b", dependsOn: ["a"], priority: "essential", kind: "method", independent: false },
    { id: "c", dependsOn: [], priority: "essential", kind: "method", independent: true },
  ]);
  assert.deepEqual(waves, [["c"]]);
  assert.deepEqual(cycle, ["a", "b"]);
});

test("the description lists every wave", () => {
  const text = describeExecution(resolveExecution([{ methodId: "swot", priority: "essential" }], null));
  assert.match(text, /Wave 1:\n  research:competitors/);
  assert.match(text, /Wave 2:\n  method:swot \(essential\) ← research:competitors, research:market/);
});

test("without research (on hold), nothing waits for a search, and what it would need is still named", () => {
  const plan = resolveExecution([{ methodId: "swot", priority: "essential" }, { methodId: "smart-goals", priority: "supporting" }], null, {}, { research: false });
  assert.ok(!plan.nodes.some(n => n.kind === "research"));
  const swot = plan.nodes.find(n => n.id === "method:swot")!;
  assert.deepEqual(swot.dependsOn, []);
  assert.deepEqual([...swot.research!.required].sort(), ["competitors", "market"]);
  assert.deepEqual(plan.waves, [["method:swot", "method:smart-goals"]]);
  assert.deepEqual(plan.errors, []);
});
