import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyContext, type ProjectContext } from "./project-context.ts";
import { methodEntry, type ConsultingMethod } from "./method-registry.ts";
import { METHOD_RESEARCH } from "./method-sources.ts";
import {
  DEFAULT_SEARCH_BUDGET, MAX_DOMAIN_SEARCHES, RESEARCH_METHODS, fillQuestion, fingerprintOf, planResearch,
  researchEnabledFor, searchBudget, tasksForMethod,
} from "./research-plan.ts";
import { RESEARCH_QUESTIONS } from "./method-metadata.ts";

/** Patryk's test project (the brief of 2026-12-17), as the context builder would read it. */
const PATRYK = "Ich möchte KI-Brillen aus China importieren und unsere Consulting- und Coaching-Software AgentiX darauf integrieren. " +
  "Ich möchte herausfinden, ob die Geschäftsidee wirtschaftlich und technisch realisierbar ist.";

function ctx(over: Partial<ProjectContext> = {}): ProjectContext {
  return {
    ...emptyContext({ text: PATRYK, source: "description" }),
    primaryGoal: "KI-Brillen aus China importieren und AgentiX darauf integrieren",
    industries: ["Consulting", "Wearables"],
    targetAudience: "Unternehmen, die Beratung und Coaching nutzen",
    providedInputs: ["idea"],
    ...over,
  };
}

const m = (name: string) => methodEntry(name) as ConsultingMethod;
const pick = (...names: string[]) => names.map(n => ({ method: m(n), priority: "essential" as const }));
const NOW = new Date("2026-12-17T12:00:00Z");

test("every method that needs research starts it; a method that needs none does not", () => {
  for (const n of RESEARCH_METHODS) assert.ok(researchEnabledFor(m(n)), `${n}: needs research but has no question`);
  for (const [n, r] of Object.entries(METHOD_RESEARCH)) assert.equal(RESEARCH_METHODS.includes(n), r.needs.length > 0, n);
  for (const n of ["Build / Buy / Partner Matrix", "Cost Model (TCO)", "Compliance Check", "Idea Check", "Personas"]) assert.ok(RESEARCH_METHODS.includes(n), n);
  assert.equal(researchEnabledFor(m("SMART Goals")), false);
  assert.equal(researchEnabledFor(m("Risk Register")), false, "only uses research others found");
});

test("B: methods that need no research make no research plan, so no search is made", () => {
  const plan = planResearch({ context: ctx(), methods: pick("SMART Goals", "Requirements (User Stories + MoSCoW)"), searchesLeft: 16, now: NOW });
  assert.deepEqual(plan.domains, []);
  assert.equal(plan.allocated, 0);
});

test("C: Competitor Benchmark, SWOT and Lean Canvas share the competitor questions, asked once", () => {
  const plan = planResearch({ context: ctx(), methods: pick("Competitor Benchmark", "SWOT", "Lean Canvas"), searchesLeft: 16, now: NOW });
  const competitors = plan.domains.find(d => d.agent === "competitors")!;
  const direct = competitors.tasks.filter(t => t.questionIds.includes("competitor-benchmark.direct"));
  assert.equal(direct.length, 1, "one task, not three");
  assert.deepEqual(direct[0].methods.sort(), ["competitor-benchmark", "lean-canvas", "swot"]);
  // Every question id is asked exactly once across the whole plan.
  const ids = plan.domains.flatMap(d => d.tasks.flatMap(t => t.questionIds));
  assert.equal(new Set(ids).size, ids.length);
  // The market questions SWOT and the Lean Canvas reuse run even without Market Gaps selected.
  const market = plan.domains.find(d => d.agent === "market")!;
  assert.ok(market.tasks.some(t => t.questionIds.includes("market-opportunity-gaps.size")));
  assert.ok(market.methods.includes("lean-canvas"));
  // The method sees only the tasks of its own questions.
  const lean = tasksForMethod("lean-canvas", plan.domains).flatMap(t => t.questionIds).sort();
  assert.deepEqual(lean, [
    "competitor-benchmark.direct", "competitor-benchmark.indirect", "competitor-benchmark.offer",
    "market-opportunity-gaps.size", "market-opportunity-gaps.underserved",
  ]);
});

test("one research job per domain: discovery and prices are one call, prices after discovery", () => {
  const plan = planResearch({ context: ctx(), methods: pick("Competitor Benchmark"), searchesLeft: 16, now: NOW });
  assert.deepEqual(plan.domains.map(d => d.agent), ["competitors"]);
  const order = plan.domains[0].tasks.map(t => t.id);
  assert.ok(order.indexOf("competitor-benchmark.offer") > order.indexOf("competitor-benchmark.direct"));
  assert.ok(order.indexOf("competitor-benchmark.offer") > order.indexOf("competitor-benchmark.indirect"));
});

test("D: a target market nobody named stays unknown, never invented", () => {
  const plan = planResearch({ context: ctx(), methods: pick("Market / Opportunity Gaps"), searchesLeft: 16, now: NOW });
  const size = plan.domains[0].tasks.find(t => t.id === "market-opportunity-gaps.size")!;
  assert.ok(size.unknown.includes("market"));
  assert.match(size.text, /Region nicht angegeben/);
  const bare = planResearch({ context: ctx({ industries: [] }), methods: pick("Market / Opportunity Gaps"), searchesLeft: 16, now: NOW });
  assert.match(bare.domains[0].tasks[0].text, /dem Zielmarkt \(nicht angegeben\)/);
});

test("a value the model concluded is passed on as an assumption, not as the person's word", () => {
  const c = ctx({ targetMarkets: ["Deutschland"], providedInputs: ["idea"] });
  const filled = fillQuestion(RESEARCH_QUESTIONS["market-opportunity-gaps.size"], c)!;
  assert.match(filled.text, /Deutschland/);
  assert.deepEqual(filled.assumed.map(a => a.input), ["market"]);
  const stated = fillQuestion(RESEARCH_QUESTIONS["market-opportunity-gaps.size"], { ...c, providedInputs: ["idea", "market"] })!;
  assert.deepEqual(stated.assumed, []);
});

test("A: competitors the person named are checked as a question of their own, and only when there are names", () => {
  const none = planResearch({ context: ctx(), methods: pick("Competitor Benchmark"), searchesLeft: 16, now: NOW });
  assert.ok(none.skipped.some(s => s.questionId === "competitor-benchmark.named" && s.reason === "unknown-input"));
  const named = planResearch({
    context: ctx({ knownFacts: [{ statement: "VisionaryGlass GmbH", field: "known-competitors", quote: "VisionaryGlass GmbH" }] }),
    methods: pick("Competitor Benchmark"), searchesLeft: 16, now: NOW,
  });
  const t = named.domains[0].tasks.find(x => x.id === "competitor-benchmark.named")!;
  assert.match(t.text, /VisionaryGlass GmbH/);
  assert.equal(t.required, false);
});

test("F: the plan never hands out more searches than are left, and every running domain gets some", () => {
  for (const left of [0, 1, 3, 5, 16, 40]) {
    const plan = planResearch({ context: ctx(), methods: pick("Competitor Benchmark", "Market / Opportunity Gaps", "SWOT"), searchesLeft: left, now: NOW });
    assert.ok(plan.allocated <= left, `${left}: ${plan.allocated}`);
    for (const d of plan.domains) {
      assert.ok(d.searches > 0 && d.searches <= MAX_DOMAIN_SEARCHES);
    }
    if (left === 0) assert.ok(plan.skipped.some(s => s.reason === "budget"));
  }
});

test("an essential method's domain gets its searches before a supporting one's", () => {
  const plan = planResearch({
    context: ctx(),
    methods: [{ method: m("Competitor Benchmark"), priority: "supporting" }, { method: m("Market / Opportunity Gaps"), priority: "essential" }],
    searchesLeft: 3, now: NOW,
  });
  const market = plan.domains.find(d => d.agent === "market")!;
  assert.equal(market.searches, 2);
});

test("research the project already has, still fresh, is not looked up again; stale research is", () => {
  const first = planResearch({ context: ctx(), methods: pick("Competitor Benchmark"), searchesLeft: 16, now: NOW });
  const existing = first.domains[0].tasks.map(t => ({ fingerprint: t.fingerprint, answeredAt: "2026-12-10T00:00:00Z", freshness: t.freshness }));
  const again = planResearch({ context: ctx(), methods: pick("Competitor Benchmark"), existing, searchesLeft: 16, now: NOW });
  assert.deepEqual(again.domains, []);
  // Prices are fresh for 30 days, companies for 90: two months later only the prices are asked again.
  const later = planResearch({ context: ctx(), methods: pick("Competitor Benchmark"), existing, searchesLeft: 16, now: new Date("2027-02-15T00:00:00Z") });
  assert.deepEqual(later.domains[0].tasks.map(t => t.id), ["competitor-benchmark.offer"]);
  assert.deepEqual(later.domains[0].tasks[0].dependsOn, [], "its discovery is answered, so it waits for nothing");
});

test("G: a changed target market changes only the domains whose questions name it", () => {
  const methods = pick("Competitor Benchmark", "Market / Opportunity Gaps");
  const before = planResearch({ context: ctx({ targetMarkets: ["Deutschland"], providedInputs: ["idea", "market"] }), methods, searchesLeft: 16, now: NOW });
  const after = planResearch({ context: ctx({ targetMarkets: ["Österreich"], providedInputs: ["idea", "market"] }), methods, searchesLeft: 16, now: NOW });
  const fp = (p: typeof before, a: string) => p.domains.find(d => d.agent === a)!.tasks.map(t => [t.id, t.fingerprint]);
  const changed = (a: string) => fp(before, a).filter(([id, f], i) => fp(after, a)[i][0] === id && fp(after, a)[i][1] !== f).map(([id]) => id);
  // Indirect competitors and positioning do not name the market: their research stays.
  assert.ok(changed("competitors").includes("competitor-benchmark.direct"));
  assert.ok(!changed("competitors").includes("competitor-benchmark.indirect"));
  assert.ok(!changed("competitors").includes("competitor-benchmark.positioning"));
  assert.deepEqual(changed("market").sort(), ["market-opportunity-gaps.demand", "market-opportunity-gaps.barriers", "market-opportunity-gaps.size", "market-opportunity-gaps.trends", "market-opportunity-gaps.underserved"].sort());
});

test("fingerprints are stable and differ for different text", () => {
  assert.equal(fingerprintOf("a"), fingerprintOf("a"));
  assert.notEqual(fingerprintOf("a"), fingerprintOf("b"));
  assert.match(fingerprintOf(""), /^[0-9a-f]{16}$/);
});

test("the search budget comes from the environment, within its bounds", () => {
  assert.equal(searchBudget({}), DEFAULT_SEARCH_BUDGET);
  assert.equal(searchBudget({ RESEARCH_SEARCH_BUDGET: "12" }), 12);
  assert.equal(searchBudget({ RESEARCH_SEARCH_BUDGET: "999" }), 40);
  assert.equal(searchBudget({ RESEARCH_SEARCH_BUDGET: "-3" }), 0);
  assert.equal(searchBudget({ RESEARCH_SEARCH_BUDGET: "x" }), DEFAULT_SEARCH_BUDGET);
});

test("a tight budget is shared in proportion, so no domain is left with its floor while another is full", () => {
  const plan = planResearch({ context: ctx(), methods: RESEARCH_METHODS.map(n => ({ method: m(n), priority: "essential" as const })), searchesLeft: 24, now: NOW });
  assert.equal(plan.allocated, 24);
  for (const d of plan.domains) {
    const want = Math.min(MAX_DOMAIN_SEARCHES, Math.max(2, d.tasks.reduce((n, t) => n + (t.required ? 2 : 1), 0)));
    assert.ok(d.searches >= Math.floor(want / 2), `${d.agent}: ${d.searches} of ${want}`);
  }
  assert.equal(DEFAULT_SEARCH_BUDGET, 32);
});
