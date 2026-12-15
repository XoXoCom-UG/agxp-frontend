import { NextRequest, NextResponse, after } from "next/server";
import { callerId } from "@/lib/caller-id";
import { ipGate } from "@/lib/ip-gate";
import { allowanceFor, blocked, takeRateSlot } from "@/lib/entitlement-server";
import { stripMarkerSyntax } from "@/lib/chat-input";
import { bearerOf, serviceClient } from "@/lib/server-db";
import { isProjectId } from "@/lib/conversation-server";
import {
  cleanAnswers, hasAnswers, openRound, phase, skipRound, submitRound,
} from "@/lib/questionnaire";
import {
  queueQuestionnaireReruns, queueReview, readQuestionnaire, readWorkflow, writeQuestionnaire,
} from "@/lib/workflow-server";
import { startRunner } from "@/lib/job-runner";

/** A protected preview runs the queue inside this request (startRunner). */
export const maxDuration = 300;

/**
 * The person's answers to one round of the follow-up questions (team meeting
 * 2026-12-11: a questionnaire instead of the interview), or "skip".
 *
 * Answers: the round is saved as "reviewing" and the evaluation is queued as a
 * job (lib/job-runner.ts reviewJob) — it rebuilds the context from the prompt
 * plus the answers and decides whether one more round is needed. Skip: the
 * round closes, and whatever earlier rounds answered is applied now.
 *
 * Everything is checked here, not in the browser: the project must be the
 * caller's (read under their own token), the round must be the one that is
 * open, and the answers are cleaned against that round's own questions.
 */
const fail = (status: number, code: string, error: string) => NextResponse.json({ error, code }, { status });

export async function POST(req: NextRequest) {
  const crowded = await ipGate(req, "title");
  if (crowded) return crowded;
  const userId = await callerId(req);
  if (!userId) return fail(401, "unauthorized", "Your session has expired. Sign in again.");
  if (!(await takeRateSlot(userId, "title", 10))) return fail(429, "rate_limited", "Too many requests.");

  const body = (await req.json().catch(() => null)) as { projectId?: unknown; round?: unknown; answers?: unknown; skip?: unknown } | null;
  const round = typeof body?.round === "number" && Number.isInteger(body.round) ? body.round : null;
  if (!isProjectId(body?.projectId) || round === null) return fail(400, "bad_request", "The request was incomplete.");
  const projectId = body.projectId;
  if (!(await readWorkflow(bearerOf(req), projectId))) return fail(404, "bad_request", "Unknown project.");
  const hit = blocked(await allowanceFor(userId));
  if (hit) return fail(402, hit.kind, hit.message);

  const db = serviceClient();
  if (!db) return fail(500, "server", "The server is not configured yet.");
  const q = await readQuestionnaire(db, projectId);
  const open = openRound(q);
  if (!q || !open || open.round !== round) return fail(409, "gone", "These questions were already answered.");

  const answers = body?.skip === true ? {} : cleanAnswers(open, body?.answers, stripMarkerSyntax);
  if (!hasAnswers({ ...open, answers })) {
    // Nothing answered is the same as skipping: the round closes and the earlier answers are applied.
    const next = skipRound(q, round);
    if (!(await writeQuestionnaire(db, projectId, next))) return fail(500, "server", "Your answers could not be saved. Try again.");
    if (phase(next) === "finished" && (await queueQuestionnaireReruns(db, userId, projectId, next)) > 0) {
      after(() => startRunner(req.nextUrl.origin));
    }
    return NextResponse.json({ status: "skipped" });
  }

  if (!(await writeQuestionnaire(db, projectId, submitRound(q, round, answers)))) {
    return fail(500, "server", "Your answers could not be saved. Try again.");
  }
  if (!(await queueReview(db, userId, projectId, round))) return fail(500, "server", "Your answers could not be sent on. Try again.");
  after(() => startRunner(req.nextUrl.origin));
  return NextResponse.json({ status: "reviewing" });
}
