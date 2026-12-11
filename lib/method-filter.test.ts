import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyContext, type ProjectContext } from "./project-context.ts";
import { PREREQUISITES, filterMethods } from "./method-filter.ts";
import { METHOD_REGISTRY } from "./method-registry.ts";

const ctx = (over: Partial<ProjectContext> = {}): ProjectContext =>
  ({ ...emptyContext({ text: "Eine Idee für eine App", source: "description" }), primaryGoal: "App bauen", ...over });
const names = (xs: { name?: string; method?: { name: string } }[]) => xs.map(x => x.name ?? x.method!.name);

test("a stated early stage excludes the methods that need a running project", () => {
  const r = filterMethods(ctx({ projectStage: "idea", stageBasis: "stated" }));
  for (const n of ["Weekly Ship Log", "Model Card", "Transformation Pulse Check", "A/B Test Plan", "Win Wall"]) {
    assert.ok(names(r.excluded).includes(n), `${n} should be excluded`);
  }
  assert.match(r.excluded.find(x => x.name === "Weekly Ship Log")!.reason, /build phase/);
  // No "only if" in its own text, so only ranked down, never excluded.
  assert.ok(names(r.eligible).includes("Tech Debt Log"));
});

test("an inferred or unknown stage excludes nothing: it is a soft signal", () => {
  for (const c of [ctx({ projectStage: "idea", stageBasis: "inferred" }), ctx()]) {
    const r = filterMethods(c);
    assert.deepEqual(r.excluded, []);
    assert.ok(names(r.eligible).includes("Weekly Ship Log"));
  }
  const inferred = filterMethods(ctx({ projectStage: "idea", stageBasis: "inferred" }));
  const ship = inferred.eligible.find(e => e.method.name === "Weekly Ship Log")!;
  assert.ok(ship.signals.some(s => s.startsWith("for a later stage")));
});

test("a running project keeps the monitoring methods", () => {
  const r = filterMethods(ctx({ projectStage: "running", stageBasis: "stated" }));
  assert.deepEqual(r.excluded, []);
});

test("missing information never excludes", () => {
  const r = filterMethods(ctx());
  assert.equal(r.eligible.length + r.alwaysIncluded.length, Object.keys(METHOD_REGISTRY).length);
});

test("the Lexicon is not offered: it is always included", () => {
  const r = filterMethods(ctx());
  assert.deepEqual(names(r.alwaysIncluded), ["Lexicon"]);
  assert.ok(!names(r.eligible).includes("Lexicon"));
});

test("permissions and availability exclude, with the reason", () => {
  const r = filterMethods(ctx(), { allowed: m => m.category !== "D" });
  assert.equal(r.excluded.length, 18);
  assert.ok(r.excluded.every(x => /plan/.test(x.reason)));
});

test("matching situations and goals rank a method up", () => {
  const r = filterMethods(ctx({
    situations: [{ id: "sell", basis: "stated" }],
    goals: [{ id: "market", basis: "stated" }],
    projectStage: "idea", stageBasis: "inferred",
  }));
  const top = names(r.eligible.slice(0, 6));
  assert.ok(top.includes("Competitor Benchmark"), top.join(", "));
  assert.ok(top.includes("Market / Opportunity Gaps"), top.join(", "));
});

test("every prerequisite names a registry method and only stages the method itself lists", () => {
  for (const [name, pre] of Object.entries(PREREQUISITES)) {
    const m = METHOD_REGISTRY[name];
    assert.ok(m, name);
    assert.ok(m.projectStages.every(s => pre.stages.includes(s)), `${name}: its stages ${m.projectStages} fall outside its prerequisite`);
    assert.ok(m.trigger, `${name}: a hard prerequisite without the method's own 'only if'`);
  }
});
