/**
 * research-jobs.ts — how a research plan becomes jobs and rows, and what a
 * method reads back from them (2026-12-17). Pure, like lib/workflow-plan.ts:
 * lib/workflow-server.ts and lib/job-runner.ts do the reading and writing.
 *
 * One research job per domain ("research:competitors"). The domain's row in
 * agxp_project_research keeps every task the project asked of it, by question
 * id, each with when it was answered: a later plan (a method added, the target
 * market changed) compares fingerprints and asks again only what changed or
 * went stale, under a new job key, and only the methods whose questions those
 * are wait for it. Everything else stays answered (scenario G).
 */

import type { ResearchAgentId } from "./method-sources.ts";
import type { ConsultingMethod } from "./method-registry.ts";
import type { DomainPlan, ExistingResearch, ResearchTask } from "./research-plan.ts";
import { researchEnabledFor } from "./research-plan.ts";

/** A task as the domain's row keeps it. */
export interface StoredTask extends ResearchTask {
  /** When a run answered it (ISO); null while it is asked or when the run failed. */
  answeredAt: string | null;
}

export interface ResearchJobRow {
  key: string;
  kind: "research";
  payload: { agent: ResearchAgentId; fingerprint: string; searches: number; version: number };
  depends_on: string[];
  /** Research starts before the methods that wait for it. */
  priority: number;
  /** A search that failed is tried once more, then the methods go on without it. */
  max_attempts: number;
}

export const RESEARCH_JOB_ATTEMPTS = 2;

/** A research job that already exists: its status and the question set it was asked with. */
export interface ExistingJob {
  status: string;
  fingerprint: string;
}

/**
 * The key of a domain's job. The same question set still queued or running is
 * the same job (a retried plan queues nothing twice). Otherwise a new key:
 * "research:<agent>" the first time, then one per question set
 * ("research:market@1a2b3c4d"), and a counter when the same set is asked again
 * after its run failed — so a retry is a new job.
 */
export function researchJobKey(agent: ResearchAgentId, fingerprint: string, existing: Map<string, ExistingJob>): string {
  const base = `research:${agent}`;
  const mine = [...existing].filter(([k]) => k === base || k.startsWith(`${base}@`));
  const open = mine.find(([, j]) => j.fingerprint === fingerprint && (j.status === "queued" || j.status === "running"));
  if (open) return open[0];
  if (!existing.has(base)) return base;
  const set = `${base}@${fingerprint.slice(0, 8)}`;
  if (!existing.has(set)) return set;
  let n = 2;
  while (existing.has(`${set}.${n}`)) n++;
  return `${set}.${n}`;
}

/** The research jobs of a plan, and which jobs each method waits for. */
export function researchJobs(
  domains: DomainPlan[],
  existingJobs: Map<string, ExistingJob>,
  versions: Partial<Record<ResearchAgentId, number>>,
): { jobs: ResearchJobRow[]; waits: Map<string, string[]> } {
  const keyOf = new Map<ResearchAgentId, string>();
  for (const d of domains) keyOf.set(d.agent, researchJobKey(d.agent, d.fingerprint, existingJobs));
  const jobs = domains.map(d => ({
    key: keyOf.get(d.agent)!,
    kind: "research" as const,
    payload: { agent: d.agent, fingerprint: d.fingerprint, searches: d.searches, version: (versions[d.agent] ?? 0) + 1 },
    depends_on: d.dependsOn.map(a => keyOf.get(a)).filter((k): k is string => !!k),
    priority: 0,
    max_attempts: RESEARCH_JOB_ATTEMPTS,
  }));
  const waits = new Map<string, string[]>();
  for (const d of domains) for (const m of d.methods) waits.set(m, [...(waits.get(m) ?? []), keyOf.get(d.agent)!]);
  return { jobs, waits };
}

/**
 * The domain's tasks after a new plan: a task with the same id is replaced
 * (its question changed, or it is asked again), every other task stays as it
 * was — answered or not.
 */
export function mergeTasks(previous: StoredTask[], asked: ResearchTask[]): StoredTask[] {
  const out = new Map<string, StoredTask>(previous.map(t => [t.id, t]));
  for (const t of asked) out.set(t.id, { ...t, answeredAt: null });
  return [...out.values()];
}

/** What a domain's row says is already researched, for the next plan. */
export function existingResearch(rows: { questions: unknown }[]): ExistingResearch[] {
  return rows.flatMap(r => asTasks(r.questions))
    .filter(t => t.answeredAt)
    .map(t => ({ fingerprint: t.fingerprint, answeredAt: t.answeredAt!, freshness: t.freshness }));
}

/** The stored tasks of a row, whatever shape the jsonb has. */
export function asTasks(v: unknown): StoredTask[] {
  return (Array.isArray(v) ? v : []).filter((t): t is StoredTask =>
    !!t && typeof t === "object" && typeof (t as StoredTask).id === "string" && typeof (t as StoredTask).text === "string"
    && Array.isArray((t as StoredTask).questionIds) && typeof (t as StoredTask).fingerprint === "string");
}

/** Marks the tasks one run asked as answered, at `at`. */
export function markAnswered(tasks: StoredTask[], askedIds: string[], at: string): StoredTask[] {
  return tasks.map(t => (askedIds.includes(t.id) ? { ...t, answeredAt: at } : t));
}

/** The question ids a method is written from: its own and those it reuses. */
export const methodQuestionIds = (m: ConsultingMethod): string[] => m.researchQuestions.map(q => q.id);

/**
 * The stored tasks a method reads: those that carry one of its questions.
 * Taken from the registry's ids, not from who asked first, so SWOT finds the
 * competitor questions the Competitor Benchmark already answered.
 */
export function tasksOfMethod(m: ConsultingMethod, rows: { questions: unknown }[]): StoredTask[] {
  const ids = new Set(methodQuestionIds(m));
  return rows.flatMap(r => asTasks(r.questions)).filter(t => t.questionIds.some(id => ids.has(id)));
}

/**
 * The research a method lacks when it is written. A method that starts no
 * research lacks every domain it would need (none, as RESEARCH_METHODS holds
 * every method that needs one). A research method lacks a domain when none of its questions there has
 * a finding — research that failed, ran out of budget, or found nothing.
 */
export function missingResearchFor(
  m: ConsultingMethod,
  findings: { agent: ResearchAgentId; questionIds: string[] }[],
): ResearchAgentId[] {
  if (!researchEnabledFor(m)) return m.researchDependencies;
  const mine = new Set(methodQuestionIds(m));
  const domains = [...new Set(m.researchQuestions.map(q => q.agent))];
  return domains.filter(a => !findings.some(f => f.agent === a && f.questionIds.some(id => mine.has(id))));
}
