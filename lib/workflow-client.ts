import { createClient } from "@/lib/supabase";
import type { WorkflowView } from "@/lib/workflow-view";

/**
 * The browser's half of the project workflow (2026-12-11). Start is one
 * request that returns as soon as the project exists; everything after it —
 * plan, research, methods — runs on the server as jobs, and the screen learns
 * about it from Supabase Realtime (the three workflow tables are in the
 * supabase_realtime publication, migration 0040, and RLS lets each person see
 * only their own rows). On any change it reads the whole view again from the
 * status route, so the screen never assembles state from half a payload.
 */

export class WorkflowError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

async function token(): Promise<string> {
  const { data } = await createClient().auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new WorkflowError("Your session has expired. Sign in again.", "unauthorized");
  return t;
}

/** One key per prompt: the same Start twice is one project. */
export function newStartKey(): string {
  return crypto.randomUUID();
}

/** Steps 1-4 on the server; resolves with the project as soon as it exists. */
export async function startProject(input: { prompt: string; key: string }): Promise<{ projectId: string }> {
  const auth = await token();
  const res = await fetch("/api/projects/start", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth}` },
    body: JSON.stringify({ prompt: input.prompt, key: input.key }),
  }).catch(() => null);
  if (!res) throw new WorkflowError("The connection failed. Check your internet and try again.", "network");
  const json = await res.json().catch(() => null) as { projectId?: string; error?: string; code?: string } | null;
  if (!res.ok || !json?.projectId) throw new WorkflowError(json?.error || "The project could not be started. Try again.", json?.code ?? "server");
  return { projectId: json.projectId };
}

/** The workflow as the server has it; null for a project from before workflows. */
export async function fetchWorkflow(projectId: string): Promise<WorkflowView | null> {
  const auth = await token();
  const res = await fetch(`/api/projects/workflow?id=${encodeURIComponent(projectId)}`, {
    headers: { Authorization: `Bearer ${auth}` }, cache: "no-store",
  });
  if (!res.ok) throw new WorkflowError("The project's status could not be read.", "server");
  const json = await res.json() as { workflow: WorkflowView | null };
  return json.workflow;
}

/** Runs one method again (Try again on a failed or preliminary method). */
export async function rerunMethod(projectId: string, methodId: string): Promise<void> {
  const auth = await token();
  const res = await fetch("/api/projects/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth}` },
    body: JSON.stringify({ projectId, methodId, key: crypto.randomUUID() }),
  }).catch(() => null);
  if (!res?.ok) {
    const json = await res?.json().catch(() => null) as { error?: string } | null;
    throw new WorkflowError(json?.error || "The method could not be started again.", "server");
  }
}

/** Marks a research finding as not relevant; the methods that read it are written again without it. */
export async function dismissFinding(projectId: string, findingId: string): Promise<void> {
  const auth = await token();
  const res = await fetch("/api/projects/research/dismiss", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth}` },
    body: JSON.stringify({ projectId, findingId }),
  }).catch(() => null);
  if (!res?.ok) {
    const json = await res?.json().catch(() => null) as { error?: string } | null;
    throw new WorkflowError(json?.error || "The finding could not be marked. Try again.", "server");
  }
}

/**
 * Sends one round of the follow-up questions: the answers (question id → what
 * was picked or written), or nothing to skip it. The server evaluates them as
 * a job; the screen learns of the outcome through the workflow's own changes.
 */
export async function answerQuestionnaire(projectId: string, round: number, answers: Record<string, string[]> | null): Promise<void> {
  const auth = await token();
  const res = await fetch("/api/projects/questionnaire", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth}` },
    body: JSON.stringify(answers ? { projectId, round, answers } : { projectId, round, skip: true }),
  }).catch(() => null);
  if (!res?.ok) {
    const json = await res?.json().catch(() => null) as { error?: string } | null;
    throw new WorkflowError(json?.error || "Your answers could not be sent. Try again.", "server");
  }
}

/**
 * Calls `onChange` whenever a row of this project's workflow or methods
 * changes. Returns the unsubscribe.
 */
export function subscribeWorkflow(projectId: string, onChange: () => void): () => void {
  const supabase = createClient();
  const filter = `project_id=eq.${projectId}`;
  const channel = supabase.channel(`workflow:${projectId}`);
  // The research tables too (0040 / 0043): "Researching…" and the sources arrive live.
  for (const table of ["agxp_project_workflows", "agxp_project_methods", "agxp_project_research", "agxp_research_findings"]) {
    channel.on("postgres_changes", { event: "*", schema: "public", table, filter }, () => onChange());
  }
  channel.subscribe();
  return () => { void supabase.removeChannel(channel); };
}
