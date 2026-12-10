/**
 * plan-validation.ts — never trust the planner's output (Ana, 2026-12-10).
 *
 * validatePlan() checks a ConsultingPlan against the registry, the account's
 * permissions and the rules, deterministically, and reports every problem with
 * a code. planWithValidation() runs the planner, and when its plan is invalid
 * asks it ONCE more with the problems listed (MAX_PLAN_ATTEMPTS); when that is
 * still invalid it repairs what it can by removing the faulty entries — and
 * says so — or, with nothing usable left, falls back to the rules' plan. The
 * outcome always carries its status and its issues: an invalid plan is never
 * passed on as if it were valid.
 *
 * Suggested and deferred methods are part of the plan but never executed: only
 * `selectedMethods` reach the dependency resolver (lib/dependency-resolver.ts).
 */

import { METHOD_REGISTRY, methodEntry } from "./method-registry.ts";
import type { FilterResult } from "./method-filter.ts";
import type { ProjectContext } from "./project-context.ts";
import { RESEARCH_AGENT_IDS } from "./method-sources.ts";
import {
  clipText, fallbackPlan, readPlan, withRegistryParts, type CheckedPlan, type ConsultingPlan,
} from "./consulting-planner.ts";
import { resolveExecution } from "./dependency-resolver.ts";

export type IssueCode =
  | "schema"             // the reply is not the plan's JSON
  | "no-selection"       // nothing selected
  | "unknown-method"     // an id the registry does not have
  | "not-eligible"       // disabled, not permitted, or hard-incompatible (the rules' reason is given)
  | "always-included"    // the Lexicon selected: it is added anyway
  | "duplicate"          // the same method twice, or in two lists
  | "empty-field"        // a required text left empty
  | "bad-priority"       // a priority other than essential / supporting
  | "no-essential"       // no method marked essential
  | "unknown-research"   // a research agent that does not exist
  | "unresolved-dependency" // a method builds on one the registry does not know
  | "dependency-not-planned" // a method builds on one that is not selected: it runs without that input
  | "cycle";             // methods that wait on each other

export interface PlanIssue {
  code: IssueCode;
  severity: "error" | "warning";
  methodId?: string;
  message: string;
}

export interface PlanValidation {
  valid: boolean;
  issues: PlanIssue[];
}

export interface PlanValidationReport {
  /** valid: first answer passed · corrected: passed after the retry · repaired: faulty entries removed · fallback: the rules' plan. */
  status: "valid" | "corrected" | "repaired" | "fallback";
  attempts: number;
  /** Every problem found on the way, including those of rejected attempts. */
  issues: PlanIssue[];
}

/** One retry after the first answer; more costs money and rarely helps. */
export const MAX_PLAN_ATTEMPTS = 2;

const PRIORITIES = new Set(["essential", "supporting"]);

/** A method by its id only: a name is not an id. */
const byId = (id: string) => Object.values(METHOD_REGISTRY).find(m => m.id === id) ?? null;

/** Checks a plan; changes nothing. */
export function validatePlan(plan: ConsultingPlan, filtered: FilterResult): PlanValidation {
  const issues: PlanIssue[] = [];
  const err = (code: IssueCode, message: string, methodId?: string) => issues.push({ code, severity: "error", message, methodId });
  const warn = (code: IssueCode, message: string, methodId?: string) => issues.push({ code, severity: "warning", message, methodId });

  const eligible = new Set(filtered.eligible.map(e => e.method.id));
  const excluded = new Map(filtered.excluded.map(x => [x.methodId, x.reason] as const));
  const always = new Set(filtered.alwaysIncluded.map(m => m.id));

  /** Whether an id may appear in the plan at all; reports why not. */
  const usable = (id: string, list: string): boolean => {
    if (always.has(id)) { warn("always-included", `${id} in ${list}: it is in every project anyway`, id); return false; }
    if (!byId(id)) { err("unknown-method", `${id} in ${list} is not a method id of the registry`, id); return false; }
    if (excluded.has(id)) { err("not-eligible", `${id} in ${list}: ${excluded.get(id)}`, id); return false; }
    if (!eligible.has(id)) { err("not-eligible", `${id} in ${list} was not offered to the planner`, id); return false; }
    return true;
  };

  if (plan.selectedMethods.length === 0) err("no-selection", "no method was selected");

  const seen = new Map<string, string>();
  const once = (id: string, list: string) => {
    if (seen.has(id)) { err("duplicate", `${id} appears in ${seen.get(id)} and in ${list}`, id); return false; }
    seen.set(id, list);
    return true;
  };

  for (const s of plan.selectedMethods) {
    if (!once(s.methodId, "selectedMethods")) continue;
    if (!usable(s.methodId, "selectedMethods")) continue;
    if (!PRIORITIES.has(s.priority)) err("bad-priority", `${s.methodId}: priority "${s.priority}"`, s.methodId);
    for (const field of ["reason", "supportedDecision", "expectedValue"] as const) {
      if (!clipText(s[field] ?? "")) err("empty-field", `${s.methodId}: ${field} is empty`, s.methodId);
    }
  }
  for (const [list, items] of [["suggestedMethods", plan.suggestedMethods], ["deferredMethods", plan.deferredMethods]] as const) {
    for (const s of items) {
      if (!once(s.methodId, list)) continue;
      if (!usable(s.methodId, list)) continue;
      if (!clipText(s.reason ?? "")) err("empty-field", `${s.methodId} in ${list}: reason is empty`, s.methodId);
    }
  }
  for (const m of plan.missingInformation) {
    if (!clipText(m.field) || !clipText(m.question)) err("empty-field", "a missingInformation entry without field or question");
  }

  const selected = plan.selectedMethods.filter(s => eligible.has(s.methodId));
  if (selected.length && !selected.some(s => s.priority === "essential")) warn("no-essential", "no selected method is essential");

  // Dependencies: research agents must exist; a method built on another is ordered after it, or runs without it.
  const selectedIds = new Set(selected.map(s => s.methodId));
  for (const s of selected) {
    const m = byId(s.methodId)!;
    for (const a of [...m.researchDependencies, ...m.optionalResearch]) {
      if (!RESEARCH_AGENT_IDS.includes(a)) err("unknown-research", `${m.id} needs research "${a}", which no agent does`, m.id);
    }
    for (const dep of m.methodDependencies) {
      const d = methodEntry(dep);
      if (!d) err("unresolved-dependency", `${m.id} builds on "${dep}", which the registry does not have`, m.id);
      else if (!selectedIds.has(d.id)) warn("dependency-not-planned", `${m.id} builds on ${d.id}, which is not selected: it runs without that input`, m.id);
    }
  }
  const execution = resolveExecution(selected, null);
  for (const e of execution.errors) err("cycle", e);

  return { valid: !issues.some(i => i.severity === "error"), issues };
}

/** The plan with every entry an error was about removed, or null when nothing selected survives. */
export function repairPlan(plan: ConsultingPlan, filtered: FilterResult): ConsultingPlan | null {
  const eligible = new Set(filtered.eligible.map(e => e.method.id));
  const seen = new Set<string>();
  const keep = (id: string) => eligible.has(id) && !seen.has(id) && (seen.add(id), true);
  const selectedMethods = plan.selectedMethods
    .filter(s => PRIORITIES.has(s.priority) && clipText(s.reason) && clipText(s.supportedDecision) && clipText(s.expectedValue))
    .filter(s => keep(s.methodId))
    .map(s => ({ ...s, reason: clipText(s.reason), supportedDecision: clipText(s.supportedDecision), expectedValue: clipText(s.expectedValue) }));
  if (selectedMethods.length === 0) return null;
  if (!selectedMethods.some(s => s.priority === "essential")) selectedMethods[0] = { ...selectedMethods[0], priority: "essential" };
  const others = (xs: { methodId: string; reason: string }[]) =>
    xs.filter(s => clipText(s.reason)).filter(s => keep(s.methodId)).map(s => ({ methodId: s.methodId, reason: clipText(s.reason) }));
  return {
    consultingFocus: plan.consultingFocus.map(clipText).filter(Boolean).slice(0, 3),
    selectedMethods,
    suggestedMethods: others(plan.suggestedMethods),
    deferredMethods: others(plan.deferredMethods),
    missingInformation: plan.missingInformation
      .filter(m => clipText(m.field) && clipText(m.question))
      .map(m => ({ field: clipText(m.field), question: clipText(m.question), affectedMethods: [...new Set(m.affectedMethods.filter(id => eligible.has(id)))] }))
      .slice(0, 8),
  };
}

/** The follow-up turn of the retry: what was wrong, and what to send back. */
export function correctionPrompt(issues: PlanIssue[]): string {
  const errors = issues.filter(i => i.severity === "error");
  return [
    "Your plan cannot be used as it is. Problems found by the app:",
    ...errors.map(i => `- ${i.message}`),
    "",
    "Return the complete corrected plan in the same schema. Use only method ids from the eligible list, each in one list only; " +
      "every selected method needs a priority (essential or supporting), a reason, the decision it supports and its expected value.",
  ].join("\n");
}

/** A finished planner call: its reply text, or null when the call itself failed or was refused. */
export type PlannerCall = (correction: { previousReply: string; prompt: string } | null) => Promise<string | null>;

/**
 * Runs the planner with validation, a bounded retry, repair and the fallback.
 * Never throws for a bad plan, and never reports a bad plan as valid.
 */
export async function planWithValidation(call: PlannerCall, ctx: ProjectContext, filtered: FilterResult): Promise<CheckedPlan> {
  const issues: PlanIssue[] = [];
  let last: ConsultingPlan | null = null;
  let correction: { previousReply: string; prompt: string } | null = null;
  let attempts = 0;

  while (attempts < MAX_PLAN_ATTEMPTS) {
    attempts++;
    const text = await call(correction);
    if (text === null) break; // the call failed: a retry with the same input is the SDK's job, not ours
    const read = readPlan(text);
    if (!("plan" in read)) {
      const schemaIssues = read.errors.slice(0, 10).map(e => ({ code: "schema" as const, severity: "error" as const, message: e }));
      issues.push(...schemaIssues);
      correction = { previousReply: text, prompt: correctionPrompt(schemaIssues) };
      continue;
    }
    last = read.plan;
    const v = validatePlan(read.plan, filtered);
    issues.push(...v.issues);
    if (v.valid) {
      return { ...withRegistryParts(read.plan, filtered), validation: { status: attempts === 1 ? "valid" : "corrected", attempts, issues } };
    }
    correction = { previousReply: text, prompt: correctionPrompt(v.issues) };
  }

  const repaired = last ? repairPlan(last, filtered) : null;
  if (repaired && validatePlan(repaired, filtered).valid) {
    return { ...withRegistryParts(repaired, filtered), validation: { status: "repaired", attempts, issues } };
  }
  const fallback = fallbackPlan(ctx, filtered);
  const check = validatePlan(fallback, filtered);
  return {
    ...withRegistryParts(fallback, filtered),
    validation: { status: "fallback", attempts, issues: [...issues, ...check.issues] },
  };
}
