import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyContext, type ProjectContext } from "./project-context.ts";
import { methodEntry, type ConsultingMethod } from "./method-registry.ts";
import { planResearch } from "./research-plan.ts";
import {
  existingResearch, markAnswered, mergeTasks, missingResearchFor, researchJobKey, researchJobs, tasksOfMethod,
  type ExistingJob, type StoredTask,
} from "./research-jobs.ts";

const m = (name: string) => methodEntry(name) as ConsultingMethod;
const pick = (...names: string[]) => names.map(n => ({ method: m(n), priority: "essential" as const }));
const ctx = (over: Partial<ProjectContext> = {}): ProjectContext => ({
  ...emptyContext({ text: "Ich möchte KI-Brillen aus China importieren.", source: "description" }),
  primaryGoal: "KI-Brillen aus China importieren und AgentiX darauf integrieren",
  industries: ["Wearables"],
  providedInputs: ["idea"],
  ...over,
});
const NOW = new Date("2026-12-17T12:00:00Z");
const jobs = (entries: [string, ExistingJob][]) => new Map(entries);

test("one job per domain; methods wait only for the domains of their own questions", () => {
  const plan = planResearch({ context: ctx(), methods: pick("Competitor Benchmark", "SWOT", "SMART Goals"), searchesLeft: 16, now: NOW });
  const { jobs: rows, waits } = researchJobs(plan.domains, new Map(), {});
  assert.deepEqual(rows.map(r => r.key).sort(), ["research:competitors", "research:market"]);
  assert.ok(rows.every(r => r.kind === "research" && r.payload.version === 1 && r.max_attempts === 2));
  assert.deepEqual(waits.get("competitor-benchmark"), ["research:competitors"]);
  assert.deepEqual(waits.get("swot")!.sort(), ["research:competitors", "research:market"]);
  assert.equal(waits.has("smart-goals"), false, "a method without research waits for nothing");
  assert.equal(rows.reduce((s, r) => s + r.payload.searches, 0), plan.allocated);
});

test("the same questions planned twice are the same job; a failed run asked again is a new one", () => {
  assert.equal(researchJobKey("market", "abcdef1234567890", new Map()), "research:market");
  const running = jobs([["research:market", { status: "running", fingerprint: "abcdef1234567890" }]]);
  assert.equal(researchJobKey("market", "abcdef1234567890", running), "research:market");
  const changed = jobs([["research:market", { status: "done", fingerprint: "1111111111111111" }]]);
  assert.equal(researchJobKey("market", "abcdef1234567890", changed), "research:market@abcdef12");
  const failedTwice = jobs([
    ["research:market", { status: "done", fingerprint: "1111111111111111" }],
    ["research:market@abcdef12", { status: "failed", fingerprint: "abcdef1234567890" }],
  ]);
  assert.equal(researchJobKey("market", "abcdef1234567890", failedTwice), "research:market@abcdef12.2");
});

const stored = (domains: ReturnType<typeof planResearch>["domains"], at: string | null) =>
  domains.map(d => ({ agent: d.agent, questions: d.tasks.map(t => ({ ...t, answeredAt: at })) as StoredTask[] }));

test("G: naming the target market later asks again only what depends on it", () => {
  // The largest budget: two domains may take 12 each, and something must be left for the second plan.
  const before = planResearch({ context: ctx(), methods: pick("Competitor Benchmark", "Market / Opportunity Gaps"), searchesLeft: 40, now: NOW });
  const rows = stored(before.domains, "2026-12-17T10:00:00Z");
  const after = planResearch({
    context: ctx({ targetMarkets: ["Deutschland"], providedInputs: ["idea", "market"] }),
    methods: pick("Competitor Benchmark", "Market / Opportunity Gaps"),
    existing: existingResearch(rows), searchesLeft: 40 - before.allocated, now: NOW,
  });
  const asked = after.domains.flatMap(d => d.tasks.flatMap(t => t.questionIds));
  assert.ok(asked.length > 0);
  for (const id of asked) {
    const was = before.domains.flatMap(d => d.tasks).find(t => t.questionIds.includes(id));
    assert.ok(!was || /Zielmarkt|Region/.test(was.text), `${id} is asked again although it did not depend on the market`);
  }
  // The new tasks replace the old ones by id, everything else stays answered.
  const competitors = after.domains.find(d => d.agent === "competitors");
  if (competitors) {
    const old = rows.find(r => r.agent === "competitors")!.questions;
    const merged = mergeTasks(old, competitors.tasks);
    const ids = new Set([...old, ...competitors.tasks].map(t => t.id));
    assert.equal(merged.length, ids.size, "nothing lost, nothing twice");
    for (const t of merged) {
      const asked = competitors.tasks.some(n => n.id === t.id);
      assert.equal(t.answeredAt, asked ? null : "2026-12-17T10:00:00Z", t.id);
    }
  }
});

test("answered tasks are marked; a stored row reads back what a method needs, even when another method asked", () => {
  const plan = planResearch({ context: ctx(), methods: pick("Competitor Benchmark"), searchesLeft: 16, now: NOW });
  const rows = stored(plan.domains, null);
  const marked = markAnswered(rows[0].questions, [rows[0].questions[0].id], "2026-12-17T11:00:00Z");
  assert.equal(marked.filter(t => t.answeredAt).length, 1);
  assert.equal(existingResearch([{ questions: marked }]).length, 1);
  // SWOT reuses the competitor questions the Competitor Benchmark asked.
  const swot = tasksOfMethod(m("SWOT"), rows).flatMap(t => t.questionIds);
  assert.ok(swot.includes("competitor-benchmark.direct"));
  assert.ok(!swot.includes("competitor-benchmark.positioning"));
  assert.deepEqual(existingResearch([{ questions: "garbage" }, { questions: [{ id: 1 }] }]), []);
});

test("E: a research method lacks a domain only when none of its questions there has a finding", () => {
  const cb = m("Competitor Benchmark");
  assert.deepEqual(missingResearchFor(cb, []), ["competitors"]);
  assert.deepEqual(missingResearchFor(cb, [{ agent: "competitors", questionIds: ["competitor-benchmark.direct"] }]), []);
  assert.deepEqual(missingResearchFor(cb, [{ agent: "competitors", questionIds: ["market-opportunity-gaps.size"] }]), ["competitors"]);
  // A finding for another question does not count; one for its own does.
  const tco = m("Cost Model (TCO)");
  assert.deepEqual(missingResearchFor(tco, [{ agent: "tools", questionIds: ["x"] }]), ["tools"]);
  assert.deepEqual(missingResearchFor(tco, [{ agent: "tools", questionIds: ["cost-model-tco.q1"] }]), []);
});
