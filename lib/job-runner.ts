import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/server-db";
import { allowanceFor, blocked, beginAiCall, settleAiCall, type SpentTokens } from "@/lib/entitlement-server";
import { estimateInputTokens, reserveMicroUsd, usageMicroUsd } from "@/lib/cost";
import { contextSystemPrompt, needsClarification, type ProjectContext } from "@/lib/project-context";
import { filterMethods } from "@/lib/method-filter";
import { PLANNER_SYSTEM, type CheckedPlan } from "@/lib/consulting-planner";
import { MAX_PLAN_ATTEMPTS } from "@/lib/plan-validation";
import { methodModulePrompt, moduleRefusal, cleanUpstream } from "@/lib/method-modules";
import { draftSource } from "@/lib/method-draft";
import {
  CONTEXT_MAX_OUTPUT, MODULE_MAX_OUTPUT, PLANNER_INPUT_CHARS, PLANNER_MAX_OUTPUT, REVIEW_INPUT_CHARS, REVIEW_MAX_OUTPUT,
  buildContext, contextContent, emptySpent, moduleContent, planProject, reviewQuestionnaire, runModule, tryBuildContext,
} from "@/lib/ai-steps";
import {
  MAX_ROUNDS, addGapRound, answersText, applyReview, mayCheckGaps, openPointsOf, phase, type ReviewVerdict,
} from "@/lib/questionnaire";
import {
  byId, executionFor, jobRows, judgeResult, methodRows, moduleNotes, type MethodStatus,
} from "@/lib/workflow-plan";
import { kickRunner, markChecked, queueGaps, queueQuestionnaireReruns, readQuestionnaire, writeQuestionnaire } from "@/lib/workflow-server";
import type { StartInput } from "@/lib/workflow-server";

/**
 * The job runner (Ana, 2026-12-11): the durable half of Start. It is invoked
 * as its own request — app/api/jobs/run, by Start, by every job that finishes
 * and by the workspace when a job waited too long — claims batches of ready
 * jobs from agxp_jobs and runs them to the end INSIDE that request (awaited,
 * nothing left dangling after the response). There is no cron (2026-12-11):
 * before it stops, a runner waits for a job that comes due within the next
 * minute (a retry, an account that was busy) and runs it too, so a project
 * finishes with the browser closed. A job holds a lease for longer than the function may
 * live; if the function dies, the lease runs out and the next runner takes the
 * job again. Closing the browser changes nothing here.
 *
 *   plan      steps 5-13: context, filter, planner, validation, dependencies,
 *             the saved plan, the consultant's configuration, the method rows
 *             and the method jobs. Each piece is saved as soon as it exists
 *             and reused on a retry, so a retry never pays twice.
 *   method    one method module; its result is validated, saved, and only then
 *             shown — "completed", or "preliminary" with what it lacks.
 *   review    (a plan job with payload.step "review", queued when the person
 *             answers a questionnaire round, lib/questionnaire.ts) rebuilds the
 *             context from the prompt plus the answers, asks the model whether
 *             that is enough or one more round is needed, and when the
 *             questionnaire is finished queues the methods the answers affect.
 *
 * Every model call takes a lease like any other (beginAiCall); an account that
 * is busy defers the job without using up an attempt. A failed method fails
 * alone: the jobs after it still run, with what there is.
 *
 * Web research is on hold (Ana, 2026-12-11): there are no research jobs. A
 * method that would need research is written without it and saved as
 * "preliminary" ("Written without research"); the database keeps the 'research'
 * job kind and agxp_project_research (0040) for when it comes back.
 */

/** Longer than the runner may live (maxDuration 300 s), so a lease never ends under a running job. */
export const JOB_LEASE_SECONDS = 330;
/** How many jobs one runner takes at once. */
export const BATCH = 6;
/** Every model call of a job stops before the function would be cut off. */
const JOB_TIMEOUT_MS = 270_000;

interface Job {
  id: string;
  project_id: string;
  owner_id: string;
  key: string;
  kind: "plan" | "method";
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

type Outcome = { outcome: "done" | "failed" | "retry" | "defer"; error?: string; retryIn?: number };

class Deferred extends Error {}
class Refused extends Error {}

interface Meter { spent: SpentTokens; estimated: number }

/**
 * Gets the queue running for a request that just changed it: a runner of its
 * own when the kick goes through, otherwise (a protected preview) the runner
 * right here, inside this request — the caller runs it in after() and has
 * maxDuration 300.
 */
export async function startRunner(origin: string): Promise<void> {
  if (!(await kickRunner(origin))) await runJobs(origin);
}

/**
 * How long a runner keeps taking work: a job it starts may run JOB_TIMEOUT_MS
 * (270 s), and the function lives 300 s, so it claims only in its first 25 s.
 */
const RUNNER_BUDGET_MS = 25_000;
/** A job due further ahead than this is left to the next kick or status read. */
const WAIT_AHEAD_MS = 60_000;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Claims and runs batches until there is nothing ready; then, while its
 * budget lasts, waits for the next job due soon and goes on. A job due after
 * its budget (but within WAIT_AHEAD_MS) gets a fresh runner before this one
 * stops. Retries and deferrals are 20 s at most, so a runner kicked by the
 * job that just finished is normally there to take them. Returns how many jobs ran.
 */
export async function runJobs(origin: string): Promise<{ ran: number; error?: string }> {
  const db = serviceClient();
  if (!db) return { ran: 0, error: "SUPABASE_SERVICE_ROLE_KEY is not set" };
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { ran: 0, error: "ANTHROPIC_API_KEY is not set" };
  const anthropic = new Anthropic({ apiKey });
  const started = Date.now();
  let ran = 0;
  for (;;) {
    const worker = crypto.randomUUID();
    const { data, error } = await db.rpc("agxp_claim_jobs", { p_worker: worker, p_limit: BATCH, p_lease_seconds: JOB_LEASE_SECONDS });
    if (error) {
      console.error("[jobs] could not claim:", error.message);
      return { ran, error: error.message };
    }
    const jobs = (data ?? []) as Job[];
    if (jobs.length) {
      await Promise.allSettled(jobs.map(job => runOne(db, anthropic, worker, job, origin)));
      ran += jobs.length;
    }
    if (jobs.length && Date.now() - started < RUNNER_BUDGET_MS) continue;
    if (jobs.length) break;
    // Nothing ready: is something due soon? Then wait for it instead of leaving it to nobody.
    const { data: next } = await db.from("agxp_jobs").select("run_after").eq("status", "queued")
      .order("run_after").limit(1).maybeSingle();
    const dueIn = next ? new Date(next.run_after as string).getTime() - Date.now() : Infinity;
    if (dueIn > WAIT_AHEAD_MS) break;
    const left = RUNNER_BUDGET_MS - (Date.now() - started);
    if (dueIn > left) {
      // Not within this runner's budget: wait what it may, then hand over to a fresh one.
      if (left > 0) await sleep(left);
      await kickRunner(origin);
      break;
    }
    await sleep(Math.max(250, dueIn + 250));
  }
  return { ran };
}

async function runOne(db: SupabaseClient, anthropic: Anthropic, worker: string, job: Job, origin: string) {
  const started = Date.now();
  const meter: Meter = { spent: emptySpent(), estimated: 0 };
  let result: Outcome;
  try {
    result = job.kind === "plan"
      ? (job.payload.step === "review" ? await reviewJob(db, anthropic, job, meter)
        : job.payload.step === "gaps" ? await gapsJob(db, anthropic, job, meter)
          : await planJob(db, anthropic, job, meter))
      : job.kind === "method" ? await methodJob(db, anthropic, job, meter)
        : { outcome: "failed", error: "Research is not available yet." };
  } catch (err) {
    if (err instanceof Deferred) result = { outcome: "defer", retryIn: 20 };
    else if (err instanceof Refused) result = { outcome: "failed", error: err.message };
    else {
      console.error(`[jobs] ${job.key} failed:`, err);
      result = { outcome: "retry", error: "The step failed unexpectedly.", retryIn: Math.min(20, 10 * job.attempts) };
    }
  }
  const { data: status } = await db.rpc("agxp_finish_job", {
    p_job: job.id, p_worker: worker, p_outcome: result.outcome, p_error: result.error ?? null, p_retry_seconds: result.retryIn ?? 0,
    p_usage: { ...meter.spent, estimated: meter.estimated, cost: usageMicroUsd(meter.spent), durationMs: Date.now() - started },
  });
  await afterJob(db, job, result, status as string | null);
  // The next step may be ready now: a runner of its own, so it does not wait for this batch.
  await kickRunner(origin);
}

/** Keeps the rows the person sees in step with what the job queue now says. */
async function afterJob(db: SupabaseClient, job: Job, result: Outcome, status: string | null) {
  const final = status === "failed";
  const now = new Date().toISOString();
  if (job.kind === "method" && result.outcome !== "done") {
    const methodId = String(job.payload.methodId ?? "");
    const { data: row } = await db.from("agxp_project_methods").select("status, result_version, limitations")
      .eq("project_id", job.project_id).eq("method_id", methodId).maybeSingle();
    if (row && !["completed", "preliminary"].includes(row.status)) {
      // A rerun that fails keeps the last good result, with the error beside it.
      const hadResult = (row.result_version ?? 0) > 0;
      const back = hadResult ? ((row.limitations ?? []).length ? "preliminary" : "completed") : "failed";
      await db.from("agxp_project_methods").update(final
        ? { status: back, error: result.error ?? "The method could not be written.", updated_at: now }
        : { status: "queued", error: result.outcome === "defer" ? null : result.error ?? null, updated_at: now })
        .eq("project_id", job.project_id).eq("method_id", methodId);
    }
  } else if (job.kind === "plan" && job.payload.step === "review") {
    // An evaluation that could not run must not leave the round waiting for ever.
    if (final) await abandonReview(db, job);
  } else if (job.kind === "plan" && job.payload.step === "gaps") {
    // A gap check that could not run for good (budget, model): the document stays
    // as it is, and the chat stops saying the questions are coming.
    if (final) await markChecked(db, job.project_id);
  } else if (job.kind === "plan" && final) {
    await db.from("agxp_project_workflows").update({ status: "failed", error: result.error ?? "The plan could not be made.", updated_at: now })
      .eq("project_id", job.project_id);
  }
  await refreshMethodStatuses(db, job.project_id);
  await db.rpc("agxp_refresh_workflow", { p_project: job.project_id });
  // The methods of this wave are all written: is anything still open that the person can answer?
  if (job.kind === "method") await maybeCheckGaps(db, job.owner_id, job.project_id);
}

/** Queues the gap check when no method is still running and the questionnaire may go on. */
async function maybeCheckGaps(db: SupabaseClient, owner: string, projectId: string) {
  const { data: busy } = await db.from("agxp_jobs").select("id").eq("project_id", projectId).eq("kind", "method")
    .not("status", "in", "(done,failed)").limit(1);
  if (busy?.length) return;
  const q = await readQuestionnaire(db, projectId);
  if (!mayCheckGaps(q)) return;
  await queueGaps(db, owner, projectId, q!.rounds.length);
}

/**
 * Waiting or queued — what a method that has not started is doing, read from
 * the jobs it waits for: waiting while something it needs is not finished,
 * queued once it could start.
 */
export async function refreshMethodStatuses(db: SupabaseClient, projectId: string) {
  const [{ data: rows }, { data: jobs }] = await Promise.all([
    db.from("agxp_project_methods").select("method_id, status, depends_on").eq("project_id", projectId)
      .in("status", ["queued", "waiting_for_dependencies", "researching"]),
    db.from("agxp_jobs").select("key, status").eq("project_id", projectId),
  ]);
  const state = new Map((jobs ?? []).map(j => [j.key as string, j.status as string]));
  for (const r of rows ?? []) {
    const deps = (r.depends_on ?? []) as string[];
    const next: MethodStatus = deps.some(d => !["done", "failed", undefined].includes(state.get(d)))
      ? "waiting_for_dependencies" : "queued";
    if (next !== r.status) {
      await db.from("agxp_project_methods").update({ status: next, updated_at: new Date().toISOString() })
        .eq("project_id", projectId).eq("method_id", r.method_id).eq("status", r.status);
    }
  }
}

/** The lease every model call of a job takes, sized for the job; a busy account defers. */
async function admit(owner: string, kind: "plan" | "method", reserve: number, meter: Meter) {
  const allowance = await allowanceFor(owner);
  const hit = blocked(allowance);
  if (hit) throw new Refused(hit.message);
  const admitted = await beginAiCall(allowance, owner, kind, reserve);
  if ("hit" in admitted) {
    if (admitted.status === 429) throw new Deferred();
    throw new Refused(admitted.hit.message);
  }
  meter.estimated += reserve;
  return admitted.lease;
}

const settle = (lease: Awaited<ReturnType<typeof admit>>, spent: SpentTokens) =>
  settleAiCall(lease, spent).catch(err => console.error("[jobs] usage not recorded:", err));

/* ----------------------------------- plan ---------------------------------- */

async function planJob(db: SupabaseClient, anthropic: Anthropic, job: Job, meter: Meter): Promise<Outcome> {
  const { data: wf } = await db.from("agxp_project_workflows").select("*").eq("project_id", job.project_id).maybeSingle();
  if (!wf) throw new Refused("The project's workflow is missing.");
  const input = wf.input as StartInput;
  let context = (wf.context ?? null) as ProjectContext | null;
  let plan = (wf.plan ?? null) as CheckedPlan | null;

  if (!context || !plan) {
    const reserve =
      reserveMicroUsd(estimateInputTokens({ chars: contextSystemPrompt().length + contextContent(input.text).length }), CONTEXT_MAX_OUTPUT) +
      MAX_PLAN_ATTEMPTS * reserveMicroUsd(estimateInputTokens({ chars: PLANNER_SYSTEM.length + PLANNER_INPUT_CHARS }), PLANNER_MAX_OUTPUT);
    const lease = await admit(job.owner_id, "plan", reserve, meter);
    const signal = AbortSignal.timeout(JOB_TIMEOUT_MS);
    try {
      // 5. The context, saved at once: a retry starts from here.
      if (!context) {
        context = await buildContext(anthropic, input, meter.spent, signal);
        await db.from("agxp_project_workflows").update({ context, updated_at: new Date().toISOString() }).eq("project_id", job.project_id);
      }
      // 6-8. Filter, planner, validation. The interview is not a precondition:
      // even an input with no clear objective gets a plan (the rules' ranking at
      // worst) and the question goes to the missing information.
      const filtered = filterMethods(context);
      plan = await planProject(anthropic, context, filtered, meter.spent, signal);
    } finally {
      await settle(lease, meter.spent);
    }
  }

  // 9. Dependencies, over what will really run (the Lexicon included).
  const execution = executionFor(plan, context);
  const runnable = new Set(execution.waves.flat());
  const missing = [
    ...(needsClarification(context) && context.clarificationQuestion
      ? [{ field: "Ziel", question: context.clarificationQuestion, affectedMethods: [] as string[] }] : []),
    ...plan.missingInformation,
  ];

  // 10-11. The plan and the consultant's configuration, saved once (a retry keeps the version).
  if (!wf.plan) {
    await db.from("agxp_project_workflows").update({
      plan,
      plan_version: (wf.plan_version ?? 0) + 1,
      execution,
      consultant: { consultingFocus: plan.consultingFocus, methods: plan.selectedMethods, alwaysIncluded: plan.alwaysIncluded },
      missing_information: missing,
      planned_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("project_id", job.project_id);
  }

  // 12. A row per method. 13. Its job. Keys are unique: nothing twice.
  const rows = methodRows(plan, execution).map(r => ({
    ...r,
    project_id: job.project_id,
    owner_id: job.owner_id,
    ...(runnable.has(`method:${r.method_id}`) ? {} : { status: "failed", error: "Its dependencies form a cycle, so it cannot run." }),
  }));
  const jobs = jobRows(execution);
  const { error: rowError } = await db.from("agxp_project_methods").upsert(rows, { onConflict: "project_id,method_id", ignoreDuplicates: true });
  if (rowError) throw new Error(rowError.message);
  const { error: jobError } = await db.from("agxp_jobs").upsert(
    jobs.filter(j => runnable.has(j.key)).map(j => ({ ...j, project_id: job.project_id, owner_id: job.owner_id })),
    { onConflict: "project_id,key", ignoreDuplicates: true });
  if (jobError) throw new Error(jobError.message);

  // The consultant's methods, for the Agent Dashboard: the catalog rows by name.
  const { data: project } = await db.from("agxp_projects").select("consultant_agent_id, status").eq("id", job.project_id).maybeSingle();
  if (project?.consultant_agent_id) {
    const { data: catalog } = await db.from("methods").select("id").in("name", rows.map(r => r.name));
    if (catalog?.length) {
      await db.from("agent_methods").upsert(catalog.map(c => ({ agent_id: project.consultant_agent_id, method_id: c.id })),
        { onConflict: "agent_id,method_id", ignoreDuplicates: true });
    }
  }
  await db.from("agxp_project_workflows").update({ status: "running", updated_at: new Date().toISOString() })
    .eq("project_id", job.project_id).eq("status", "planning");
  if (project?.status === "Planning") {
    await db.from("agxp_projects").update({ status: "In Progress" }).eq("id", job.project_id).eq("status", "Planning");
  }

  // The methods are on their way. The one questionnaire is made when they are
  // written (gapsJob), from what they still mark open; here it only starts empty.
  // Optional: whatever goes wrong here never fails the plan.
  await startQuestionnaire(db, job.project_id)
    .catch(err => console.error("[jobs] the questionnaire was not started:", err));
  return { outcome: "done" };
}

/* ------------------------------- the questionnaire ------------------------------ */

/**
 * The questionnaire starts empty. Written once: when the column already has a
 * value — even an empty one — a retry leaves it alone. Without the column
 * (migration 0041) the app simply has no questionnaire.
 */
async function startQuestionnaire(db: SupabaseClient, projectId: string) {
  const { data: has } = await db.from("agxp_project_workflows").select("questionnaire").eq("project_id", projectId).maybeSingle();
  if (!has || has.questionnaire) return;
  await writeQuestionnaire(db, projectId, { rounds: [] });
}

/**
 * The evaluation after a round was answered: the context is rebuilt from the
 * prompt plus every answer (so the consultant and the methods read it), then
 * the model says enough or asks one more short round. With no round left open,
 * the methods the answers affect are queued — once.
 */
async function reviewJob(db: SupabaseClient, anthropic: Anthropic, job: Job, meter: Meter): Promise<Outcome> {
  const roundNo = Number(job.payload.round);
  const [{ data: wf }, q] = await Promise.all([
    db.from("agxp_project_workflows").select("input, context").eq("project_id", job.project_id).maybeSingle(),
    readQuestionnaire(db, job.project_id),
  ]);
  if (!wf) throw new Refused("The project's workflow is missing.");
  const round = q?.rounds.find(r => r.round === roundNo);
  if (!q || !round || round.status !== "reviewing") return { outcome: "done" }; // already evaluated: nothing twice

  const input = wf.input as StartInput;
  const before = (wf.context ?? null) as ProjectContext | null;
  const { data: rows } = await db.from("agxp_project_methods").select("method_id, name, missing, limitations")
    .eq("project_id", job.project_id).order("position");
  const methods = (rows ?? []).map(r => ({
    id: String(r.method_id), name: String(r.name),
    missing: [...(Array.isArray(r.missing) ? r.missing : []), ...(Array.isArray(r.limitations) ? r.limitations : [])]
      .filter((x): x is string => typeof x === "string" && !x.startsWith("Not written yet")).slice(0, 4),
  }));

  const reserve =
    reserveMicroUsd(estimateInputTokens({ chars: contextSystemPrompt().length + contextContent(input.text).length + answersText(q).length }), CONTEXT_MAX_OUTPUT) +
    reserveMicroUsd(estimateInputTokens({ chars: REVIEW_INPUT_CHARS }), REVIEW_MAX_OUTPUT);
  const lease = await admit(job.owner_id, "plan", reserve, meter);
  const signal = AbortSignal.timeout(JOB_TIMEOUT_MS);
  let verdict: ReviewVerdict | null = null;
  try {
    // The context from the prompt plus the answers; its description stays what the person first wrote.
    const rebuilt = await tryBuildContext(anthropic, { ...input, text: `${input.text}\n\n${answersText(q)}` }, meter.spent, signal);
    const context: ProjectContext | null = rebuilt ? { ...rebuilt, description: input.text, source: input.source } : before;
    if (rebuilt) {
      await db.from("agxp_project_workflows").update({ context, updated_at: new Date().toISOString() }).eq("project_id", job.project_id);
    }
    // The last round is never followed by another: no need to ask the model.
    if (context && round.round < MAX_ROUNDS) {
      verdict = await reviewQuestionnaire(anthropic, { context, methods, q, round: round.round + 1 }, meter.spent, signal);
    }
  } finally {
    await settle(lease, meter.spent);
  }

  const next = applyReview(q, roundNo, verdict ?? { enough: true, note: "", questions: [] }, new Date().toISOString());
  if (!(await writeQuestionnaire(db, job.project_id, next))) throw new Error("The questionnaire could not be saved.");
  if (phase(next) === "finished") {
    const queued = await queueQuestionnaireReruns(db, job.owner_id, job.project_id, next);
    // Nothing to write again: the loop looks at the document as it is. Otherwise
    // it looks when the rewritten methods are done (afterJob).
    if (queued === 0) await maybeCheckGaps(db, job.owner_id, job.project_id);
  }
  return { outcome: "done" };
}

/**
 * The loop (Ana, 2026-12-15: the interview goes on until nothing is open). The
 * methods are written; what they still mark "offen" and a person can answer
 * becomes the next short round. Nothing open — or nothing sensible to ask — and
 * the questionnaire is complete.
 */
async function gapsJob(db: SupabaseClient, anthropic: Anthropic, job: Job, meter: Meter): Promise<Outcome> {
  const [{ data: wf }, q] = await Promise.all([
    db.from("agxp_project_workflows").select("context").eq("project_id", job.project_id).maybeSingle(),
    readQuestionnaire(db, job.project_id),
  ]);
  if (!wf || !q || !mayCheckGaps(q) || q.rounds.length !== Number(job.payload.rounds)) return { outcome: "done" };
  const context = (wf.context ?? null) as ProjectContext | null;
  if (!context) { await markChecked(db, job.project_id); return { outcome: "done" }; }
  const { data: rows } = await db.from("agxp_project_methods").select("method_id, name, missing")
    .eq("project_id", job.project_id).order("position");
  const methods = (rows ?? []).map(r => ({
    id: String(r.method_id), name: String(r.name),
    missing: (Array.isArray(r.missing) ? r.missing : []).filter((x): x is string => typeof x === "string"),
  }));
  const open = openPointsOf(methods);
  // The questionnaire exists to give the consultant context about the person, not
  // only to close marked gaps: the model always sees the open points, what the
  // context lacks and the assumptions, and decides what only the person can settle.

  const reserve = reserveMicroUsd(estimateInputTokens({ chars: REVIEW_INPUT_CHARS }), REVIEW_MAX_OUTPUT);
  const lease = await admit(job.owner_id, "plan", reserve, meter);
  let verdict: ReviewVerdict | null = null;
  try {
    verdict = await reviewQuestionnaire(anthropic, {
      context, methods: methods.map(m => ({ ...m, missing: m.missing.slice(0, 4) })),
      open: open.flatMap(m => m.points.map(p => `${m.name}: ${p}`)).slice(0, 24), q, round: q.rounds.length + 1,
    }, meter.spent, AbortSignal.timeout(JOB_TIMEOUT_MS));
  } finally {
    await settle(lease, meter.spent);
  }
  // The model could not be asked or answered unreadably: try again (the job retries), never silently no questionnaire.
  if (!verdict) throw new Error("The questionnaire could not be made.");
  const next = addGapRound(q, verdict, new Date().toISOString());
  if (next !== q) {
    if (!(await writeQuestionnaire(db, job.project_id, next))) throw new Error("The questionnaire could not be saved.");
  } else {
    await markChecked(db, job.project_id);
  }
  return { outcome: "done" };
}

/** A review that failed for good (the account's budget, an unreadable project): the round closes, nothing else happens. */
async function abandonReview(db: SupabaseClient, job: Job) {
  const q = await readQuestionnaire(db, job.project_id);
  const round = q?.rounds.find(r => r.round === Number(job.payload.round));
  if (!q || !round || round.status !== "reviewing") return;
  await writeQuestionnaire(db, job.project_id, { rounds: q.rounds.map(r => (r === round ? { ...r, status: "done" as const } : r)) });
}

/* ---------------------------------- method --------------------------------- */

/** The conversation as source for a rerun: the person's and the consultant's words, markers left out. */
async function conversationText(db: SupabaseClient, projectId: string): Promise<string> {
  const { data } = await db.from("agxp_project_messages").select("role, content")
    .eq("project_id", projectId).eq("column_type", "consultant").order("created_at");
  const lines = (data ?? []).map(m => `${m.role === "user" ? "Nutzer" : "Berater"}: ${String(m.content).replace(/\[\[[^\]]*\]\]/g, "").trim()}`);
  return draftSource(lines.join("\n\n"));
}

async function methodJob(db: SupabaseClient, anthropic: Anthropic, job: Job, meter: Meter): Promise<Outcome> {
  const m = byId(String(job.payload.methodId ?? ""));
  if (!m || !m.enabled) throw new Refused("This method is not available.");
  const [{ data: wf }, { data: row }] = await Promise.all([
    db.from("agxp_project_workflows").select("input, context").eq("project_id", job.project_id).maybeSingle(),
    db.from("agxp_project_methods").select("result_version").eq("project_id", job.project_id).eq("method_id", m.id).maybeSingle(),
  ]);
  if (!wf || !row) throw new Refused("The project's workflow is missing.");
  const ctx = (wf.context ?? null) as ProjectContext | null;
  const refusal = moduleRefusal(m, { projectStage: ctx?.projectStage, stageBasis: ctx?.stageBasis });
  if (refusal) throw new Refused(`This method does not fit the project yet: ${refusal}.`);

  await db.from("agxp_project_methods").update({ status: "generating", error: null, updated_at: new Date().toISOString() })
    .eq("project_id", job.project_id).eq("method_id", m.id);

  // What it is written from: the person's text and the results it builds on.
  // No web research yet, so all the research it would need is missing.
  const { data: upstreamRows } = await db.from("agxp_project_methods").select("method_id, sections").eq("project_id", job.project_id)
    .in("method_id", m.methodDependencies.map(n => byId(n)?.id ?? n)).in("status", ["completed", "preliminary"]);
  const missingResearch = m.researchDependencies;
  const upstream = cleanUpstream(m, (upstreamRows ?? []).map(r => ({
    methodId: r.method_id,
    text: (Array.isArray(r.sections) ? r.sections : []).map((s: { heading?: string; label: string; text: string }) => `## ${s.heading || s.label}\n${s.text}`).join("\n\n"),
  })));
  const source = job.payload.source === "conversation"
    ? (await conversationText(db, job.project_id)) || (wf.input as StartInput).text
    : (wf.input as StartInput).text;
  // What the person answered to the follow-up questions is part of what they said.
  const answers = answersText(await readQuestionnaire(db, job.project_id));
  const content = moduleContent(answers ? `${source}\n\n${answers}` : source, upstream, moduleNotes(m, missingResearch));

  const reserve = 2 * reserveMicroUsd(estimateInputTokens({ chars: methodModulePrompt(m).length + content.length }), MODULE_MAX_OUTPUT);
  const lease = await admit(job.owner_id, "method", reserve, meter);
  let written;
  try {
    written = await runModule(anthropic, m, content, meter.spent, AbortSignal.timeout(JOB_TIMEOUT_MS));
  } finally {
    await settle(lease, meter.spent);
  }

  // Validated before it is saved, saved before it is shown.
  const judged = judgeResult(m, written.sections, missingResearch);
  if (!judged) return { outcome: "retry", error: "The method came back without a usable result.", retryIn: 15 };
  const { error } = await db.from("agxp_project_methods").update({
    status: judged.status,
    sections: judged.sections,
    missing: judged.missing,
    limitations: judged.limitations,
    error: null,
    result_version: (row.result_version ?? 0) + 1,
    completed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("project_id", job.project_id).eq("method_id", m.id);
  if (error) throw new Error(error.message);
  return { outcome: "done" };
}
