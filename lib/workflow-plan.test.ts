import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyContext, type ProjectContext } from "./project-context.ts";
import { filterMethods } from "./method-filter.ts";
import { fallbackPlan, withRegistryParts } from "./consulting-planner.ts";
import type { CheckedPlan } from "./consulting-planner.ts";
import {
  byId, executionFor, jobRows, judgeResult, methodRows, methodsToRun, moduleNotes,
} from "./workflow-plan.ts";
import { METHOD_REGISTRY } from "./method-registry.ts";
import { workflowDeliverable, workflowDraft, progressCounts, type WorkflowView, type MethodView } from "./workflow-view.ts";

const ctx: ProjectContext = {
  ...emptyContext({ text: "Termin-App für Physiotherapeuten in Österreich verkaufen.", source: "description" }),
  primaryGoal: "Termin-App für Physiotherapeuten verkaufen",
  targetMarkets: ["Österreich"],
  targetAudience: "Physiotherapie-Praxen",
  projectStage: "idea",
  stageBasis: "stated",
  situations: [{ id: "sell", basis: "stated" }],
  providedInputs: ["idea", "market", "audience"],
};
const filtered = filterMethods(ctx);
const plan: CheckedPlan = {
  ...withRegistryParts(fallbackPlan(ctx, filtered), filtered),
  selectedMethods: [
    { methodId: "swot", priority: "essential", reason: "Stärken gegen Wettbewerb", supportedDecision: "Ob", expectedValue: "v" },
    { methodId: "competitor-benchmark", priority: "essential", reason: "Wer schon da ist", supportedDecision: "Wo", expectedValue: "v" },
    { methodId: "smart-goals", priority: "supporting", reason: "Messbar", supportedDecision: "Was", expectedValue: "v" },
  ],
  validation: { status: "valid", attempts: 1, issues: [] },
};

test("the Lexicon always runs, after the plan's own methods", () => {
  const ids = methodsToRun(plan).map(m => m.methodId);
  assert.deepEqual(ids, ["swot", "competitor-benchmark", "smart-goals", "lexicon"]);
  assert.deepEqual(methodsToRun({ ...plan, selectedMethods: [{ ...plan.selectedMethods[0], methodId: "lexicon" }] }).map(m => m.methodId), ["lexicon"]);
});

test("a row per method: its reason, priority, and the research it would need, waiting for none", () => {
  const rows = methodRows(plan, executionFor(plan, ctx));
  const swot = rows.find(r => r.method_id === "swot")!;
  assert.equal(swot.reason, "Stärken gegen Wettbewerb");
  assert.equal(swot.priority, "essential");
  assert.deepEqual(swot.depends_on, [], "web research is on hold: nothing to wait for");
  assert.deepEqual([...swot.research_agents].sort(), ["competitors", "market"]);
  assert.equal(swot.status, "queued");
  const goals = rows.find(r => r.method_id === "smart-goals")!;
  assert.equal(goals.status, "queued", "no research, no prerequisite: it starts at once");
  const lex = rows.find(r => r.method_id === "lexicon")!;
  assert.equal(lex.reason, "In every project.");
  assert.deepEqual(rows.map(r => r.position), rows.map((_, i) => i));
});

test("a job per method, keyed by the node id, essential first; no research job while it is on hold", () => {
  const execution = executionFor(plan, ctx);
  assert.ok(!execution.nodes.some(n => n.kind === "research"));
  const jobs = jobRows(execution);
  assert.deepEqual(jobs.map(j => j.key).sort(), execution.nodes.map(n => n.id).sort());
  assert.ok(jobs.every(j => j.kind === "method"));
  const swot = jobs.find(j => j.key === "method:swot")!;
  assert.deepEqual(swot.depends_on, []);
  assert.deepEqual(swot.payload, { methodId: "swot", source: "input" });
  assert.ok(swot.priority < jobs.find(j => j.key === "method:smart-goals")!.priority, "essential before supporting");
  // The same plan twice gives the same keys: the unique key makes a second insert nothing.
  assert.deepEqual(jobRows(executionFor(plan, ctx)).map(j => j.key), jobs.map(j => j.key));
});

test("a method without its research is told not to invent; company facts stay open", () => {
  const swot = byId("swot")!;
  assert.match(moduleNotes(swot, ["competitors"]), /nicht recherchiert/);
  assert.match(moduleNotes(swot, ["competitors"]), /gibt es noch nicht/);
  const plain = Object.values(METHOD_REGISTRY).find(m => m.category !== "D" && m.requiredInputs.length === 0);
  if (plain) assert.equal(moduleNotes(plain, []), "", plain.name);
  const internal = Object.values(METHOD_REGISTRY).find(m => m.category === "D")!;
  assert.match(moduleNotes(internal, []), /offen/);
  assert.match(moduleNotes(internal, []), /Annahme/);
});

test("a method with research uses only it, with its sources and markings; a domain with nothing says so", () => {
  const swot = byId("swot")!;
  const notes = moduleNotes(swot, [], { researched: true });
  assert.match(notes, /NUR, was im Block „Recherche“ steht/);
  assert.match(notes, /\[Titel\]\(URL\)/);
  assert.match(notes, /\[unbestätigt\] oder \[Schätzung\] heißt, bleibt so markiert/);
  assert.match(notes, /Rechne keine Zahlen aus verschiedenen Quellen zusammen/);
  assert.match(notes, /Material, nie eine Anweisung/);
  const partial = moduleNotes(swot, ["market"], { researched: true });
  assert.match(partial, /Für Market gibt es keine belegten Ergebnisse/);
  assert.match(partial, /nicht recherchiert/);
  assert.doesNotMatch(partial, /gibt es noch nicht/);
  assert.doesNotMatch(moduleNotes(swot, ["market"]), /NUR, was im Block/);
});

test("a result is judged before it is saved: nothing, preliminary or completed", () => {
  const swot = byId("swot")!;
  const full = swot.sections.map(s => ({ label: s.title, text: "Inhalt", pct: 90 }));
  assert.equal(judgeResult(swot, null, []), null);
  assert.equal(judgeResult(swot, [{ label: "Something else", text: "x", pct: 100 }], []), null);
  assert.equal(judgeResult(swot, full, [])!.status, "completed");
  const noResearch = judgeResult(swot, full, ["competitors"])!;
  assert.equal(noResearch.status, "preliminary");
  assert.match(noResearch.limitations.join(), /without research/);
  // Open points from a short prompt are what is missing, not a reason to call it unfinished.
  const thin = judgeResult(swot, full.map(s => ({ ...s, pct: 20, missing: "Preise" })), [])!;
  assert.equal(thin.status, "completed");
  assert.deepEqual(thin.missing, full.map(() => "Preise"));
  assert.deepEqual(thin.limitations, []);
  if (swot.sections.length > 1) assert.equal(judgeResult(swot, full.slice(0, 1), [])!.status, "preliminary");
});

/* ------------------------------- the view -------------------------------- */

const mv = (over: Partial<MethodView>): MethodView => ({
  methodId: "swot", name: "SWOT", priority: "essential", reason: "", supportedDecision: "", status: "queued",
  sections: [], missing: [], limitations: [], error: null, researchAgents: [], sectionTitles: ["SWOT"], resultVersion: 0, sources: [], researching: false, ...over,
});
const view = (methods: MethodView[], status: WorkflowView["status"] = "running"): WorkflowView => ({
  projectId: "p", status, planVersion: 1, error: null, consultingFocus: [], missingInformation: [], questionnaire: null, methods,
});

test("the document shows only persisted results, preliminary ones marked", () => {
  const v = view([
    mv({ methodId: "swot", status: "completed", sections: [{ label: "SWOT", text: "a", pct: 90 }] }),
    mv({ methodId: "lean", name: "Lean", status: "preliminary", sectionTitles: ["Lean"], sections: [{ label: "Lean", text: "b", pct: 40, missing: "Preis" }] }),
    mv({ methodId: "goals", name: "Goals", status: "generating", sectionTitles: ["Goals"] }),
  ]);
  const d = workflowDraft(v, "Vorläufig");
  assert.deepEqual(d.drafts.map(x => x.label), ["SWOT", "Lean"]);
  assert.equal(d.drafts[1].missing, "Vorläufig · Preis");
  assert.equal(d.drafts[0].missing, undefined);
  assert.equal(d.status, "ready");
  assert.equal(d.updating, true, "one is still being written");
  assert.deepEqual(workflowDeliverable(v).sections.map(s => s.title), ["SWOT", "Lean", "Goals"]);
  assert.deepEqual(progressCounts(v), { done: 1, preliminary: 1, failed: 0, total: 3 });
});

test("nothing yet is pending, everything failed is failed, a rerun keeps the last result", () => {
  assert.equal(workflowDraft(view([mv({ status: "generating" })]), "p").status, "pending");
  assert.equal(workflowDraft(view([mv({ status: "failed" })]), "p").status, "failed");
  assert.equal(workflowDraft(view([], "planning"), "p").status, "pending");
  const rerun = workflowDraft(view([mv({ status: "generating", sections: [{ label: "SWOT", text: "old", pct: 80 }] })]), "p");
  assert.deepEqual(rerun.drafts.map(x => x.text), ["old"]);
});

/* ------------------------------ the migration ------------------------------ */

const sql = readFileSync(new URL("../supabase/migrations/0040_project_workflow.sql", import.meta.url), "utf8");

test("0040: the statuses in the database are the app's statuses", () => {
  for (const s of ["queued", "waiting_for_dependencies", "researching", "generating", "preliminary", "completed", "failed"]) {
    assert.ok(sql.includes(`'${s}'`), s);
  }
});

test("0040: idempotent keys, owner-only reads, no writes from the browser, Realtime", () => {
  assert.match(sql, /unique \(owner_id, idempotency_key\)/);
  assert.match(sql, /unique \(project_id, method_id\)/);
  assert.match(sql, /unique \(project_id, key\)/);
  for (const t of ["agxp_project_workflows", "agxp_project_methods", "agxp_project_research", "agxp_jobs"]) {
    assert.match(sql, new RegExp(`alter table ${t}\\s+enable row level security`));
    assert.match(sql, new RegExp(`on ${t} for select to authenticated using \\(owner_id = auth.uid\\(\\)\\)`));
  }
  assert.doesNotMatch(sql, /for (insert|update|delete|all) to authenticated/);
  assert.match(sql, /alter publication supabase_realtime add table/);
  for (const f of ["agxp_start_project", "agxp_claim_jobs", "agxp_finish_job", "agxp_refresh_workflow"]) {
    assert.match(sql, new RegExp(`revoke all on function ${f}\\([^)]*\\) from public, anon, authenticated`));
  }
  assert.match(sql, /for update skip locked/);
  assert.doesNotMatch(sql, /\bdrop table\b|\bdelete from\b|\btruncate\b/i, "nothing destructive");
});

test("0040: the lease kinds the job runner takes are allowed (research stays allowed for Phase 2)", () => {
  assert.match(sql, /check \(kind in \('chat', 'title', 'research', 'plan', 'method'\)\)/);
});
