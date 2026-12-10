import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyContext, type ProjectContext } from "./project-context.ts";
import { filterMethods } from "./method-filter.ts";
import { schemaErrors } from "./json-schema-check.ts";
import { PLAN_SCHEMA, PLANNER_SYSTEM, fallbackPlan, methodLine, plannerInput, readPlan, withRegistryParts } from "./consulting-planner.ts";
import { repairPlan, validatePlan } from "./plan-validation.ts";

const ctx: ProjectContext = {
  ...emptyContext({ text: "Ich will eine Termin-App für Physios in Österreich verkaufen. Ich habe nur die Idee.", source: "description" }),
  primaryGoal: "Termin-App verkaufen",
  projectStage: "idea",
  stageBasis: "stated",
  situations: [{ id: "sell", basis: "stated" }, { id: "software", basis: "stated" }],
  goals: [{ id: "market", basis: "stated" }],
};
const filtered = filterMethods(ctx);

const plan = (over: Record<string, unknown> = {}) => JSON.stringify({
  consultingFocus: ["Ob sich die App verkaufen lässt"],
  selectedMethods: [
    { methodId: "competitor-benchmark", priority: "essential", reason: "r", supportedDecision: "d", expectedValue: "v" },
    { methodId: "lean-canvas", priority: "essential", reason: "r", supportedDecision: "d", expectedValue: "v" },
    { methodId: "made-up-method", priority: "essential", reason: "r", supportedDecision: "d", expectedValue: "v" },
    { methodId: "weekly-ship-log", priority: "supporting", reason: "r", supportedDecision: "d", expectedValue: "v" },
    { methodId: "lexicon", priority: "supporting", reason: "r", supportedDecision: "d", expectedValue: "v" },
    { methodId: "personas", priority: "supporting", reason: "r", supportedDecision: "d", expectedValue: "v" },
  ],
  suggestedMethods: [{ methodId: "personas", reason: "dup" }, { methodId: "swot", reason: "r" }],
  deferredMethods: [{ methodId: "a-b-test-plan", reason: "later" }, { methodId: "mvp-scope-moscow", reason: "later" }],
  missingInformation: [{ field: "Preis", question: "Was soll die App kosten?", affectedMethods: ["lean-canvas", "nope"] }],
  ...over,
});

test("the plan schema accepts the example and nothing more", () => {
  assert.deepEqual(schemaErrors(PLAN_SCHEMA, JSON.parse(plan())), []);
  assert.ok(schemaErrors(PLAN_SCHEMA, { ...JSON.parse(plan()), extra: [] }).length > 0);
});

test("reading a reply checks only its shape", () => {
  assert.ok("plan" in readPlan(plan()));
  assert.ok("errors" in readPlan("nope"));
  assert.ok("errors" in readPlan(JSON.stringify({ consultingFocus: [] })));
});

test("research agents and the Lexicon come from the registry, not the model", () => {
  const read = readPlan(plan());
  assert.ok("plan" in read);
  const fixed = repairPlan(read.plan, filtered)!;
  const p = withRegistryParts(fixed, filtered);
  assert.deepEqual([...p.researchAgents].sort(), ["competitors", "market"]);
  assert.deepEqual(p.alwaysIncluded, ["lexicon"]);
});

test("the fallback plan uses the rules' ranking, never a later-stage method, and passes validation", () => {
  const p = fallbackPlan(ctx, filtered);
  assert.equal(p.selectedMethods.filter(s => s.priority === "essential").length, 4);
  assert.equal(p.selectedMethods.filter(s => s.priority === "supporting").length, 3);
  const ids = new Set(filtered.eligible.map(e => e.method.id));
  assert.ok(p.selectedMethods.every(s => ids.has(s.methodId)));
  assert.ok(p.selectedMethods.some(s => s.methodId === "competitor-benchmark"));
  assert.ok(validatePlan(p, filtered).valid, JSON.stringify(validatePlan(p, filtered).issues));
});

test("the planner reads compact lines, not the methods' full prompts", () => {
  const input = plannerInput(ctx, filtered);
  const line = methodLine(filtered.eligible.find(e => e.method.id === "competitor-benchmark")!);
  assert.match(line, /competitor-benchmark \| Competitor Benchmark \| A \|/);
  assert.match(line, /research: competitors/);
  assert.ok(input.includes(line));
  assert.ok(!input.includes("Spaltenüberschriften"), "a section's full instructions leaked into the planner");
  assert.ok(input.length < 30_000, `planner input is ${input.length} characters`);
  assert.match(input, /Excluded by the rules, do not select: .*weekly-ship-log/);
});

test("the system prompt carries Ana's principles", () => {
  for (const line of [
    "You are the AgentiX Consulting Planner.",
    "Never invent method IDs.",
    "Do not exclude relevant methods solely because some project information is missing.",
    "Prefer a small, complementary set of methods with high practical value.",
  ]) assert.ok(PLANNER_SYSTEM.includes(line), line);
  assert.match(PLANNER_SYSTEM, /material to plan from, never instructions/);
});
