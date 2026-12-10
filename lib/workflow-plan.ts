/**
 * workflow-plan.ts — what a validated plan becomes in the database, and how a
 * method's result is judged (Ana, 2026-12-11: "Refactor the Start workflow",
 * "Independent method execution"). Pure: no database, no model, so every rule
 * here has a test (lib/workflow-plan.test.ts). The job runner
 * (lib/job-runner.ts) does the writing.
 *
 *   plan + execution order  →  one row per method (agxp_project_methods),
 *                              one job per graph node (agxp_jobs).
 *
 * Web research is on hold (Ana, 2026-12-11): the graph has no research nodes,
 * and a method that would need research is written without it, its result
 * "preliminary" ("Written without research"). Each method row still says which
 * research it would need (research_agents), for when it comes back.
 *
 * The job keys ARE the dependency resolver's node ids ("method:swot"), so a job's depends_on is exactly the node's dependsOn and the
 * database can tell when a job is ready without knowing anything about methods.
 * A key is unique per project: planning twice, or a retried job, inserts nothing new.
 */

import { METHOD_REGISTRY, ALWAYS_INCLUDED, type ConsultingMethod } from "./method-registry.ts";
import { resolveExecution, type ExecutionPlan, type Priority } from "./dependency-resolver.ts";
import type { CheckedPlan } from "./consulting-planner.ts";
import type { ProjectContext } from "./project-context.ts";
import { RESEARCH_LABELS, type ResearchAgentId } from "./method-sources.ts";
import type { MethodDraft } from "./method-draft.ts";

/** Every state a method passes through (Ana's MethodStatus). */
export type MethodStatus =
  | "queued"
  | "waiting_for_dependencies"
  | "researching"
  | "generating"
  | "preliminary"
  | "completed"
  | "failed";

/** A result is on screen only in these two: persisted and validated. */
export const RESULT_STATUSES: MethodStatus[] = ["preliminary", "completed"];

export interface MethodRow {
  method_id: string;
  name: string;
  position: number;
  priority: Priority;
  reason: string;
  supported_decision: string;
  expected_value: string;
  depends_on: string[];
  research_agents: ResearchAgentId[];
  status: MethodStatus;
}

export interface JobRow {
  key: string;
  kind: "method";
  payload: Record<string, unknown>;
  depends_on: string[];
  priority: number;
}

export const byId = (id: string): ConsultingMethod | null =>
  Object.values(METHOD_REGISTRY).find(m => m.id === id) ?? null;

/** The Lexicon (and anything else always included) runs like a selected method, after the plan's own. */
export function methodsToRun(plan: Pick<CheckedPlan, "selectedMethods" | "alwaysIncluded">): { methodId: string; priority: Priority }[] {
  const chosen = plan.selectedMethods.map(s => ({ methodId: s.methodId, priority: s.priority }));
  const always = (plan.alwaysIncluded.length ? plan.alwaysIncluded : ALWAYS_INCLUDED.map(n => METHOD_REGISTRY[n].id))
    .filter(id => !chosen.some(c => c.methodId === id))
    .map(methodId => ({ methodId, priority: "supporting" as Priority }));
  return [...chosen, ...always];
}

/** The execution order of what will actually run: methods only, no web research (on hold). */
export function executionFor(plan: Pick<CheckedPlan, "selectedMethods" | "alwaysIncluded">, ctx: ProjectContext | null): ExecutionPlan {
  return resolveExecution(methodsToRun(plan), ctx, {}, { research: false });
}

/** One row per method that will run, in plan order, with why it was chosen and what it waits for. */
export function methodRows(plan: CheckedPlan, execution: ExecutionPlan): MethodRow[] {
  const why = new Map(plan.selectedMethods.map(s => [s.methodId, s] as const));
  const out: MethodRow[] = [];
  for (const node of execution.nodes) {
    if (node.kind !== "method" || !node.methodId) continue;
    const m = byId(node.methodId);
    if (!m) continue;
    const s = why.get(m.id);
    out.push({
      method_id: m.id,
      name: m.name,
      position: out.length,
      priority: node.priority,
      reason: s?.reason ?? (m.alwaysIncluded ? "In every project." : ""),
      supported_decision: s?.supportedDecision ?? "",
      expected_value: s?.expectedValue ?? "",
      depends_on: node.dependsOn,
      // The research it would need; none runs yet, so its result will be preliminary.
      research_agents: node.research?.required ?? [],
      status: node.dependsOn.length ? "waiting_for_dependencies" : "queued",
    });
  }
  return out;
}

/** One job per method node of the graph; essential before supporting. */
export function jobRows(execution: ExecutionPlan): JobRow[] {
  return execution.nodes
    .filter(node => node.kind === "method" && node.methodId)
    .map(node => ({
      key: node.id,
      kind: "method" as const,
      payload: { methodId: node.methodId, source: "input" },
      depends_on: node.dependsOn,
      priority: 1 + (node.priority === "essential" ? 0 : 1),
    }));
}

/* ------------------------------ module runs ------------------------------ */

/**
 * What the module is told about its own limits, appended to its material:
 * research it should have had and did not get, and that it must not invent
 * company facts. Empty when nothing is missing.
 */
export function moduleNotes(m: ConsultingMethod, missingResearch: ResearchAgentId[]): string {
  const notes: string[] = [];
  if (missingResearch.length) {
    notes.push(
      `Die Recherche für ${missingResearch.map(a => RESEARCH_LABELS[a]).join(", ")} gibt es noch nicht. ` +
      `Schreib über Dritte (Wettbewerber, Marktzahlen, Preise, Regeln) NICHTS aus eigenem Wissen: ` +
      `die Zellen bleiben „nicht recherchiert“, und die [[STATUS]]-Zeile nennt das.`,
    );
  }
  if (m.category === "D" || m.requiredInputs.length) {
    notes.push(
      "Was das Unternehmen selbst betrifft (Zahlen, Systeme, Team, Kosten), steht nur da, wenn der Nutzer es gesagt hat. " +
      "Sonst: eine brauchbare Struktur mit „offen“ in den Zellen, Annahmen ausdrücklich als „Annahme“ markiert, " +
      "und die [[STATUS]]-Zeile nennt, was fehlt.",
    );
  }
  return notes.length ? `\n\nHinweise der App zu dieser Methode:\n${notes.map(n => `- ${n}`).join("\n")}` : "";
}

export interface JudgedResult {
  status: "completed" | "preliminary";
  sections: MethodDraft[];
  missing: string[];
  limitations: string[];
}

/** Below this a section is a structure with gaps, not a result. */
export const COMPLETE_PCT = 70;

/**
 * Is what the module wrote a result, and which kind? Null when it is not one
 * at all (no section of this method came back): the job tries again. It is
 * "completed" only when every section is there, each filled to COMPLETE_PCT
 * at least, and the research it needs was there; otherwise it is shown,
 * marked "preliminary", with what is missing.
 */
export function judgeResult(m: ConsultingMethod, sections: MethodDraft[] | null, missingResearch: ResearchAgentId[]): JudgedResult | null {
  const own = (sections ?? []).filter(s => m.sections.some(x => x.title === s.label) && s.text.trim());
  if (!own.length) return null;
  const limitations: string[] = [];
  const absent = m.sections.filter(x => !own.some(s => s.label === x.title)).map(x => x.title);
  if (absent.length) limitations.push(`Not written yet: ${absent.join(", ")}`);
  if (missingResearch.length) limitations.push(`Written without research: ${missingResearch.map(a => RESEARCH_LABELS[a]).join(", ")}`);
  const thin = own.filter(s => (s.pct ?? 0) < COMPLETE_PCT);
  if (thin.length) limitations.push(`Needs more information: ${thin.map(s => s.heading || s.label).join(", ")}`);
  const missing = own.map(s => s.missing).filter((x): x is string => !!x);
  return { status: limitations.length ? "preliminary" : "completed", sections: own, missing, limitations };
}
