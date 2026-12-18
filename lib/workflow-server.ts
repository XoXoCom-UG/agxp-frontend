import "server-only";
import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient, userClient } from "@/lib/server-db";
import { TYPE_CATALOG } from "@/lib/agent-types";
import { emptyContext, type ProjectContext } from "@/lib/project-context";
import type { CheckedPlan } from "@/lib/consulting-planner";
import { createConsultant, type ConsultantConfig } from "@/lib/dynamic-consultant";
import { baseConsultantPrompt, type DocumentPart } from "@/lib/agent-prompt";
import { byId, type MethodStatus } from "@/lib/workflow-plan";
import type { MethodView, WorkflowView, WorkflowStatus } from "@/lib/workflow-view";
import type { MethodDraft } from "@/lib/method-draft";
import type { ResearchAgentId } from "@/lib/method-sources";
import { affectedMethodIds, asQuestionnaire, mayCheckGaps, type Questionnaire } from "@/lib/questionnaire";
import { planResearch, researchEnabledFor, searchBudget } from "@/lib/research-plan";
import { asTasks, existingResearch, mergeTasks, methodQuestionIds, researchJobs } from "@/lib/research-jobs";
import type { MethodSource } from "@/lib/workflow-view";

/**
 * The durable side of Start (Ana, 2026-12-11): everything here writes with the
 * service role, after the route has verified who the caller is, or reads with
 * the caller's own token so RLS decides what they see.
 *
 * Start is one database transaction (agxp_start_project, migration 0040):
 * the input, the project, its consultant and assistant, the workflow row and
 * the first job — or nothing. The same idempotency key returns the same
 * project, so a double click, a retried request or a refreshed tab never makes
 * a second project or counts one more against the month.
 */

/** lib/projects.ts PLACEHOLDER_PROJECT_NAME — not imported: that module is the browser's. */
const PLACEHOLDER_PROJECT_NAME = "New Project";

export interface StartInput {
  text: string;
  source: ProjectContext["source"];
  statedStage?: ProjectContext["projectStage"];
}

export class StartRefused extends Error {
  constructor(message: string, readonly code: "quota" | "invite" | "not_configured" | "server") { super(message); }
}

/** Steps 1-4: persist the input, create the project, set it planning, queue the plan. */
export async function startProject(owner: string, key: string, input: StartInput): Promise<{ projectId: string; created: boolean }> {
  const db = serviceClient();
  if (!db) throw new StartRefused("The server is not configured to start projects yet.", "not_configured");
  const general = TYPE_CATALOG.consultant.find(t => t.id === "general") ?? TYPE_CATALOG.consultant[0];
  const coach = TYPE_CATALOG.coach[0];
  const { data, error } = await db.rpc("agxp_start_project", {
    p_owner: owner,
    p_key: key,
    p_input: input,
    p_name: PLACEHOLDER_PROJECT_NAME,
    p_consultant: "Consultant",
    p_tagline: general.sub,
    p_coach_name: "Assistant",
    p_coach_tagline: coach.sub,
    p_coach_methods: [...coach.primary, ...coach.secondary],
  });
  if (error) {
    // The month's projects are used up: the 0008 trigger's own words.
    if (/projects your plan allows/i.test(error.message)) throw new StartRefused(error.message, "quota");
    if (/closed beta/i.test(error.message)) throw new StartRefused(error.message, "invite");
    console.error("[start] could not start:", error.code, error.message);
    throw new StartRefused("The project could not be started. Try again.", "server");
  }
  const row = (Array.isArray(data) ? data[0] : data) as { project_id: string; created: boolean } | null;
  if (!row?.project_id) throw new StartRefused("The project could not be started. Try again.", "server");
  return { projectId: row.project_id, created: row.created };
}

/* ---------------------------------- runner --------------------------------- */

/**
 * Who may call the job runner: only the app itself. The key is derived from
 * the service role key (an HMAC with a fixed label), which only the server
 * has — so there is no extra secret to set in Vercel (Ana, 2026-12-11: no
 * access to add CRON_SECRET), and the service role key itself never travels.
 */
export function runnerSecret(): string | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return key ? createHmac("sha256", key).update("agxp-job-runner").digest("hex") : null;
}

/**
 * Starts a job runner invocation now, without waiting for it: a request to
 * /api/jobs/run that is let go after it was sent. The runner does not read
 * the request's abort signal, so it keeps working after this side hangs up.
 * Losing a kick costs only latency: the workspace's status reads kick again
 * when a job has waited too long, and every finished job kicks the next.
 *
 * Returns false when the kick was refused or could not be sent — on a Vercel
 * preview behind Deployment Protection the app's own request gets a 401 from
 * Vercel before it reaches the route. startRunner() (lib/job-runner.ts) then
 * runs the queue in the caller's own request instead. With "Protection Bypass
 * for Automation" switched on, Vercel sets VERCEL_AUTOMATION_BYPASS_SECRET
 * and the kick carries it.
 */
/** Set by /api/jobs/run on its own answers, so a kick knows the runner (not a login page) answered. */
export const RUNNER_HEADER = "x-agxp-runner";

export async function kickRunner(origin: string): Promise<boolean> {
  const secret = runnerSecret();
  if (!secret && process.env.NODE_ENV === "production") return false;
  const headers: Record<string, string> = {};
  if (secret) headers.Authorization = `Bearer ${secret}`;
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  try {
    // redirect "manual": Vercel's protection answers with a redirect to its
    // login page, which followed would end in a 200 that is not the runner.
    const res = await fetch(`${origin}/api/jobs/run`, {
      method: "POST", headers, redirect: "manual", signal: AbortSignal.timeout(1500), cache: "no-store",
    });
    // Answered within 1.5 s: fine only if the runner itself answered (it found nothing to do).
    const ours = res.ok && res.headers.get(RUNNER_HEADER) === "1";
    if (!ours) console.error(`[jobs] the kick did not reach the runner (${res.status})`);
    return ours;
  } catch (err) {
    // Timed out on purpose: the runner is working (a refusal would have come back at once).
    return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
  }
}

/** A job that should be running and is not: queued for a while, or a lease that ran out. */
export async function hasStaleJobs(projectId: string): Promise<boolean> {
  const db = serviceClient();
  if (!db) return false;
  const now = new Date();
  const waited = new Date(now.getTime() - 20_000).toISOString();
  const { data } = await db.from("agxp_jobs").select("id")
    .eq("project_id", projectId)
    .or(`and(status.eq.queued,run_after.lt.${waited}),and(status.eq.running,locked_until.lt.${now.toISOString()})`)
    .limit(1);
  return !!data?.length;
}

/* --------------------------------- research -------------------------------- */

/**
 * Plans the web research the given methods need and queues it: one job per
 * research domain, only for questions this project has not answered yet (or
 * whose answer went stale, or changed with the context). Returns, per method
 * id, the research jobs it must wait for — empty for a method whose research
 * is already there, or that does no research.
 *
 * Idempotent: the same questions give the same job keys, so planning twice
 * queues nothing twice. Without migration 0043 (or 0040) it queues nothing and
 * every method is written without research, as before.
 */
export async function ensureResearch(db: SupabaseClient, input: {
  owner: string;
  projectId: string;
  context: ProjectContext;
  methods: { methodId: string; priority: "essential" | "supporting" }[];
}): Promise<Map<string, string[]>> {
  const none = new Map<string, string[]>();
  const methods = input.methods
    .map(x => ({ method: byId(x.methodId), priority: x.priority }))
    .filter((x): x is { method: NonNullable<ReturnType<typeof byId>>; priority: "essential" | "supporting" } => !!x.method && researchEnabledFor(x.method));
  if (!methods.length) return none;

  const [rowsRes, jobsRes, wfRes] = await Promise.all([
    db.from("agxp_project_research").select("agent, questions, run_version").eq("project_id", input.projectId),
    db.from("agxp_jobs").select("key, status, payload").eq("project_id", input.projectId).eq("kind", "research"),
    db.from("agxp_project_workflows").select("searches_reserved").eq("project_id", input.projectId).maybeSingle(),
  ]);
  if (rowsRes.error || jobsRes.error || wfRes.error) {
    // Most often migration 0043 not applied yet: the methods are written without research.
    console.error("[research] cannot plan research:", (rowsRes.error ?? jobsRes.error ?? wfRes.error)?.message);
    return none;
  }
  const rows = rowsRes.data ?? [];
  const budget = searchBudget();
  const plan = planResearch({
    context: input.context,
    methods,
    existing: existingResearch(rows),
    searchesLeft: budget - Number(wfRes.data?.searches_reserved ?? 0),
    budget,
  });
  if (!plan.domains.length) return none;

  const versions = Object.fromEntries(rows.map(r => [r.agent, Number(r.run_version ?? 0)]));
  const existingJobs = new Map((jobsRes.data ?? []).map(j => [String(j.key), {
    status: String(j.status), fingerprint: String((j.payload as { fingerprint?: unknown } | null)?.fingerprint ?? ""),
  }]));
  const { jobs, waits } = researchJobs(plan.domains, existingJobs, versions);

  // The domain rows first (what is asked, under which version), then the jobs that read them.
  for (const d of plan.domains) {
    const job = jobs.find(j => j.payload.agent === d.agent)!;
    // The same questions are already queued or running: that job and its row stay as they are.
    if (existingJobs.has(job.key)) continue;
    const previous = rows.find(r => r.agent === d.agent);
    const { error } = await db.from("agxp_project_research").upsert({
      project_id: input.projectId,
      owner_id: input.owner,
      agent: d.agent,
      status: "queued",
      questions: mergeTasks(asTasks(previous?.questions), d.tasks),
      fingerprint: d.fingerprint,
      run_version: job.payload.version,
      methods: d.methods,
      error: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "project_id,agent" });
    if (error) {
      console.error("[research] cannot write the domain:", error.message);
      return none;
    }
  }
  const { error } = await db.from("agxp_jobs").upsert(
    jobs.map(j => ({ ...j, project_id: input.projectId, owner_id: input.owner })),
    { onConflict: "project_id,key", ignoreDuplicates: true });
  if (error) {
    console.error("[research] cannot queue research:", error.message);
    return none;
  }
  return waits;
}

/**
 * A finding the person marked as not relevant: it is no longer given to any
 * method (readMethodResearch skips dismissed ones), and every method of the
 * project that reads one of its questions is written again, waiting for
 * nothing. Returns how many were queued; 0 when it was already dismissed.
 */
export async function dismissFinding(input: { projectId: string; owner: string; findingId: string }): Promise<number> {
  const db = serviceClient();
  if (!db) return 0;
  const { data: f } = await db.from("agxp_research_findings")
    .update({ dismissed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", input.findingId).eq("project_id", input.projectId).eq("owner_id", input.owner).is("dismissed_at", null)
    .select("question_ids").maybeSingle();
  if (!f) return 0;
  const asked = new Set((f.question_ids ?? []) as string[]);
  const { data: rows } = await db.from("agxp_project_methods").select("method_id").eq("project_id", input.projectId);
  let queued = 0;
  for (const r of rows ?? []) {
    const m = byId(String(r.method_id));
    if (!m || !methodQuestionIds(m).some(id => asked.has(id))) continue;
    if (await enqueueMethodRun({
      projectId: input.projectId, owner: input.owner, methodId: m.id, key: `x${input.findingId.slice(0, 8)}`,
      source: "input", reason: "Written again without a finding marked as not relevant.", waitFor: [],
    })) queued++;
  }
  return queued;
}

/* ------------------------------ a method rerun ----------------------------- */

const IN_FLIGHT_METHOD: MethodStatus[] = ["generating"];

/**
 * Runs one method module again, or for the first time when the plan did not
 * pick it (the consultant's [[RUN:]], the panel's Try again, a finding marked
 * irrelevant). Idempotent by `key`: the same message or click queues it once.
 * A method that does research waits for the research it does not have yet
 * (ensureResearch) — Try again on a method whose research failed asks again —
 * unless `waitFor` already says what to wait for.
 */
export async function enqueueMethodRun(input: {
  projectId: string;
  owner: string;
  methodId: string;
  key: string;
  source: "input" | "conversation";
  reason: string;
  waitFor?: string[];
}): Promise<boolean> {
  const db = serviceClient();
  const m = byId(input.methodId);
  if (!db || !m || !m.enabled) return false;
  const { data: wf } = await db.from("agxp_project_workflows").select("project_id, owner_id, context, input")
    .eq("project_id", input.projectId).maybeSingle();
  if (!wf || wf.owner_id !== input.owner) return false;

  const agents = m.researchDependencies;
  const waitFor: string[] = input.waitFor ?? (researchEnabledFor(m)
    ? (await ensureResearch(db, {
      owner: input.owner, projectId: input.projectId,
      context: (wf.context as ProjectContext | null) ?? emptyContext(wf.input as StartInput),
      methods: [{ methodId: m.id, priority: "supporting" }],
    })).get(m.id) ?? []
    : []);

  const { data: existing } = await db.from("agxp_project_methods").select("status, position")
    .eq("project_id", input.projectId).eq("method_id", m.id).maybeSingle();
  if (!existing) {
    const { count } = await db.from("agxp_project_methods").select("method_id", { count: "exact", head: true }).eq("project_id", input.projectId);
    await db.from("agxp_project_methods").upsert({
      project_id: input.projectId, owner_id: input.owner, method_id: m.id, name: m.name, position: count ?? 0,
      priority: "supporting", reason: input.reason, research_agents: agents, depends_on: waitFor,
      status: waitFor.length ? "waiting_for_dependencies" : "queued",
    }, { onConflict: "project_id,method_id", ignoreDuplicates: true });
  }
  const { error } = await db.from("agxp_jobs").upsert({
    project_id: input.projectId, owner_id: input.owner, key: `method:${m.id}@${input.key}`, kind: "method",
    payload: { methodId: m.id, source: input.source }, depends_on: waitFor, priority: 2,
  }, { onConflict: "project_id,key", ignoreDuplicates: true });
  if (error) {
    console.error("[workflow] could not queue a method:", error.message);
    return false;
  }
  if (existing && !IN_FLIGHT_METHOD.includes(existing.status as MethodStatus)) {
    await db.from("agxp_project_methods").update({
      status: waitFor.length ? "waiting_for_dependencies" : "queued", depends_on: waitFor, error: null, updated_at: new Date().toISOString(),
    })
      .eq("project_id", input.projectId).eq("method_id", m.id);
  }
  await db.rpc("agxp_refresh_workflow", { p_project: input.projectId });
  return true;
}

/* ------------------------------- the questionnaire ------------------------- */

/**
 * The project's questionnaire (migration 0041), or null when there is none —
 * and also when the column does not exist yet: a deployment that runs before
 * the migration only lacks the questionnaire, nothing else breaks.
 */
export async function readQuestionnaire(db: SupabaseClient, projectId: string): Promise<Questionnaire | null> {
  const { data, error } = await db.from("agxp_project_workflows").select("questionnaire").eq("project_id", projectId).maybeSingle();
  if (error) {
    if (!/questionnaire/i.test(error.message)) console.error("[questionnaire] could not read:", error.message);
    return null;
  }
  // A readable column that holds nothing yet is an empty questionnaire, not none.
  return data ? asQuestionnaire(data.questionnaire) ?? { rounds: [] } : null;
}

/** Saves it; false (logged) when that did not work — the caller carries on without it. */
export async function writeQuestionnaire(db: SupabaseClient, projectId: string, q: Questionnaire): Promise<boolean> {
  const { error } = await db.from("agxp_project_workflows")
    .update({ questionnaire: q, updated_at: new Date().toISOString() }).eq("project_id", projectId);
  if (error) console.error("[questionnaire] could not save:", error.message);
  return !error;
}

/** Queues the evaluation of an answered round (lib/job-runner.ts reviewJob); the same round queues it once. */
/**
 * The questionnaire's loop (2026-12-15): once the methods are written, look at
 * what the document still marks open and, if the person can answer it, open the
 * next round. Keyed by how many rounds exist, so it is queued once per state and
 * a method written again on its own does not ask anything new.
 */
export async function queueGaps(db: SupabaseClient, owner: string, projectId: string, rounds: number): Promise<boolean> {
  const { error } = await db.from("agxp_jobs").upsert({
    project_id: projectId, owner_id: owner, key: `gaps:${rounds}`, kind: "plan",
    payload: { step: "gaps", rounds }, priority: 1,
  }, { onConflict: "project_id,key", ignoreDuplicates: true });
  if (error) console.error("[questionnaire] could not queue the gap check:", error.message);
  return !error;
}

/**
 * The safety net for the gap check, run by the status read: when every method is
 * written and the questionnaire has not been looked at, make sure the gap job
 * exists and say whether it is waiting for a runner. A kick that was lost (a
 * protected preview refuses the app's own request) or a workflow that already
 * reads "completed" would otherwise leave the person without questions.
 */
export async function gapCheckDue(projectId: string): Promise<boolean> {
  const db = serviceClient();
  if (!db) return false;
  const q = await readQuestionnaire(db, projectId);
  if (!mayCheckGaps(q)) return false;
  const [{ data: busy }, { data: project }] = await Promise.all([
    db.from("agxp_jobs").select("id").eq("project_id", projectId).eq("kind", "method").not("status", "in", "(done,failed)").limit(1),
    db.from("agxp_projects").select("owner_id").eq("id", projectId).maybeSingle(),
  ]);
  if (busy?.length || !project) return false;
  const { count } = await db.from("agxp_project_methods").select("method_id", { count: "exact", head: true }).eq("project_id", projectId);
  if (!count) return false;
  const rounds = q!.rounds.length;
  await queueGaps(db, String(project.owner_id), projectId, rounds);
  const { data: job } = await db.from("agxp_jobs").select("status, locked_until").eq("project_id", projectId).eq("key", `gaps:${rounds}`).maybeSingle();
  if (!job) return false;
  return job.status === "queued" || (job.status === "running" && new Date(String(job.locked_until)).getTime() < Date.now());
}

/** The gap check is over, whatever it found: the chat stops saying the questions are being prepared. */
export async function markChecked(db: SupabaseClient, projectId: string): Promise<void> {
  const q = await readQuestionnaire(db, projectId);
  if (q && !q.checked && !q.rounds.length) await writeQuestionnaire(db, projectId, { rounds: [], checked: true });
}

export async function queueReview(db: SupabaseClient, owner: string, projectId: string, round: number): Promise<boolean> {
  const { error } = await db.from("agxp_jobs").upsert({
    project_id: projectId, owner_id: owner, key: `review:${round}`, kind: "plan",
    payload: { step: "review", round }, priority: 1,
  }, { onConflict: "project_id,key", ignoreDuplicates: true });
  if (error) console.error("[questionnaire] could not queue the review:", error.message);
  return !error;
}

/**
 * Once the questionnaire is finished: the methods the answers touch are
 * written again (they read the answers from the workflow row, so the rerun
 * needs nothing else). Idempotent by round: the same round queues each once.
 */
export async function queueQuestionnaireReruns(
  db: SupabaseClient, owner: string, projectId: string, q: Questionnaire, context?: ProjectContext | null,
): Promise<number> {
  const { data } = await db.from("agxp_project_methods").select("method_id, missing, priority").eq("project_id", projectId);
  // Everything is filled in at once (Ana, 2026-12-15): the methods the questions
  // name, and every method that still marks something open — all are written
  // from the prompt plus the answers, so one questionnaire is enough.
  const ids = new Set(affectedMethodIds(q, (data ?? []).map(r => String(r.method_id))));
  for (const r of data ?? []) if (Array.isArray(r.missing) && r.missing.length) ids.add(String(r.method_id));
  // The answers may have changed what the research asks (a target market named
  // now): only the questions that changed are researched again, and only the
  // methods that read them wait — and are written again (scenario G).
  const waits = context
    ? await ensureResearch(db, {
      owner, projectId, context,
      methods: (data ?? []).map(r => ({ methodId: String(r.method_id), priority: r.priority === "essential" ? "essential" as const : "supporting" as const })),
    })
    : new Map<string, string[]>();
  for (const methodId of waits.keys()) ids.add(methodId);
  const key = `q${q.rounds.length}`;
  let queued = 0;
  for (const methodId of ids) {
    if (await enqueueMethodRun({
      projectId, owner, methodId, key, source: "input", reason: "Rewritten with the answers to the questionnaire.",
      waitFor: waits.get(methodId) ?? [],
    })) queued++;
  }
  return queued;
}

/* ------------------------------ the status read ---------------------------- */

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** The workflow as the person may see it, read under their own token. Null: none, or not theirs. */
export async function readWorkflow(token: string, projectId: string): Promise<WorkflowView | null> {
  const db = userClient(token);
  if (!db) return null;
  return readWorkflowWith(db, projectId);
}

export async function readWorkflowWith(db: SupabaseClient, projectId: string): Promise<WorkflowView | null> {
  const [wf, methods] = await Promise.all([
    db.from("agxp_project_workflows").select("project_id, status, plan_version, error, plan, missing_information").eq("project_id", projectId).maybeSingle(),
    db.from("agxp_project_methods").select("method_id, name, priority, reason, supported_decision, status, sections, missing, limitations, error, research_agents, result_version").eq("project_id", projectId).order("position"),
  ]);
  if (wf.error || !wf.data) return null;
  const questionnaire = await readQuestionnaire(db, projectId);
  const research = await readResearchView(db, projectId);
  const plan = (wf.data.plan ?? null) as { consultingFocus?: unknown } | null;
  const missing = Array.isArray(wf.data.missing_information) ? wf.data.missing_information : [];
  return {
    projectId,
    status: wf.data.status as WorkflowStatus,
    planVersion: wf.data.plan_version ?? 0,
    error: wf.data.error ?? null,
    consultingFocus: asList(plan?.consultingFocus),
    missingInformation: missing.filter((x: unknown): x is { field: string; question: string; affectedMethods: string[] } =>
      !!x && typeof x === "object" && typeof (x as { question?: unknown }).question === "string"),
    questionnaire,
    methods: (methods.data ?? []).map((r): MethodView => ({
      methodId: r.method_id,
      name: r.name,
      priority: r.priority,
      reason: r.reason ?? "",
      supportedDecision: r.supported_decision ?? "",
      status: r.status,
      sections: (Array.isArray(r.sections) ? r.sections : []) as MethodDraft[],
      missing: asList(r.missing),
      limitations: asList(r.limitations),
      error: r.error ?? null,
      researchAgents: asList(r.research_agents) as ResearchAgentId[],
      sectionTitles: byId(r.method_id)?.sections.map(s => s.title) ?? [],
      resultVersion: r.result_version ?? 0,
      sources: research.sourcesFor(String(r.method_id)),
      researching: research.researching.has(String(r.method_id)),
    })),
  };
}

/**
 * The research the person may see, under their own token: per method the
 * findings its questions brought back, with their pages, and which methods are
 * waiting for research that is running now. Without migration 0043 there is
 * nothing to show and nothing breaks.
 */
async function readResearchView(db: SupabaseClient, projectId: string): Promise<{
  sourcesFor: (methodId: string) => MethodSource[];
  researching: Set<string>;
}> {
  const empty = { sourcesFor: () => [], researching: new Set<string>() };
  const [findings, sources, domains] = await Promise.all([
    db.from("agxp_research_findings").select("id, agent, question_ids, entity, claim, status, source_ids, dismissed_at, retrieved_at")
      .eq("project_id", projectId).order("created_at"),
    db.from("agxp_research_sources").select("id, url, title, publisher, source_type").eq("project_id", projectId),
    db.from("agxp_project_research").select("agent, status, methods").eq("project_id", projectId),
  ]);
  if (findings.error || sources.error) return empty;
  const page = new Map((sources.data ?? []).map(s => [String(s.id), s]));
  const researching = new Set((domains.data ?? [])
    .filter(d => d.status === "running" || d.status === "queued")
    .flatMap(d => asList(d.methods)));
  return {
    researching,
    sourcesFor: (methodId: string) => {
      const m = byId(methodId);
      if (!m) return [];
      const mine = new Set(methodQuestionIds(m));
      return (findings.data ?? [])
        .filter(f => asList(f.question_ids).some(id => mine.has(id)))
        .map((f): MethodSource => ({
          findingId: String(f.id),
          entity: f.entity ?? null,
          claim: String(f.claim ?? ""),
          status: f.status,
          dismissed: !!f.dismissed_at,
          retrievedAt: String(f.retrieved_at ?? ""),
          pages: asList(f.source_ids).map(id => page.get(id)).filter((p): p is NonNullable<typeof p> => !!p)
            .map(p => ({ url: String(p.url), title: String(p.title || p.publisher || ""), publisher: String(p.publisher ?? ""), type: String(p.source_type ?? "other") })),
        }));
    },
  };
}

/* --------------------------- the chat's consultant ------------------------- */

/**
 * The dynamic consultant of a project with a workflow, for the chat route:
 * base prompt, context, plan and every method's real status. Null for a
 * project from before the workflow (the typed prompt stays). The caller has
 * already checked, under the person's token, that the project is theirs.
 */
/**
 * The project's document as the agents read it: every method with a saved
 * result, in plan order, its sections' text. Empty for a project without a
 * workflow. Read with the service role; the chat route only calls it for a
 * project loadConversation already read under the caller's token.
 */
export async function projectDocument(projectId: string): Promise<DocumentPart[]> {
  const db = serviceClient();
  if (!db) return [];
  const { data } = await db.from("agxp_project_methods").select("name, status, sections")
    .eq("project_id", projectId).order("position");
  return (data ?? [])
    .filter(m => Array.isArray(m.sections) && m.sections.length)
    .map(m => ({
      name: String(m.name ?? ""),
      status: String(m.status ?? ""),
      sections: (m.sections as { heading?: string; label?: string; text?: string }[])
        .map(s => ({ heading: String(s.heading || s.label || ""), text: String(s.text ?? "") }))
        .filter(s => s.text.trim()),
    }));
}

/**
 * The consultant of a project that has no workflow (an older project, or one
 * whose plan job has not written its rows): the same base, no plan, no methods.
 * Since 2026-12-15 there is no typed interview prompt any more, so every
 * consultant is this one.
 */
export function plainConsultant(projectId: string, name: string): ConsultantConfig {
  return createConsultant({
    basePrompt: baseConsultantPrompt(name),
    projectContext: emptyContext({ text: "", source: "description" }),
    consultingFocus: [],
    availableMethods: [],
    projectId,
  });
}

export async function consultantFor(projectId: string, name: string): Promise<ConsultantConfig | null> {
  const db = serviceClient();
  if (!db) return null;
  const { data: wf } = await db.from("agxp_project_workflows").select("status, input, context, plan").eq("project_id", projectId).maybeSingle();
  if (!wf) return null;
  const { data: methods } = await db.from("agxp_project_methods").select("method_id, status, limitations, sections")
    .eq("project_id", projectId).order("position");
  const plan = (wf.plan ?? null) as CheckedPlan | null;
  const input = wf.input as StartInput;
  return createConsultant({
    basePrompt: baseConsultantPrompt(name),
    projectContext: (wf.context as ProjectContext | null) ?? emptyContext(input),
    consultingFocus: plan?.consultingFocus ?? [],
    availableMethods: plan?.selectedMethods ?? [],
    projectId,
    workflowStatus: wf.status,
    methodResults: (methods ?? []).map(m => ({
      methodId: m.method_id,
      status: m.status,
      summary: Array.isArray(m.limitations) && m.limitations.length ? String(m.limitations[0]) : undefined,
    })),
  });
}
