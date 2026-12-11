import { NextRequest, NextResponse, after } from "next/server";
import { callerId } from "@/lib/caller-id";
import { ipGate } from "@/lib/ip-gate";
import { allowanceFor, blocked, takeRateSlot } from "@/lib/entitlement-server";
import { bearerOf } from "@/lib/server-db";
import { isProjectId } from "@/lib/conversation-server";
import { runnableMethod } from "@/lib/method-modules";
import { enqueueMethodRun, readWorkflow } from "@/lib/workflow-server";
import { startRunner } from "@/lib/job-runner";

/** A protected preview runs the queue inside this request (startRunner). */
export const maxDuration = 300;

/**
 * Runs one method module of a project again (the panel's Try again on a
 * failed or preliminary method), as a job like every other. The project is
 * checked under the caller's own token first; `key` makes a double click one run.
 */
export async function POST(req: NextRequest) {
  const crowded = await ipGate(req, "title");
  if (crowded) return crowded;
  const userId = await callerId(req);
  if (!userId) return NextResponse.json({ error: "Your session has expired. Sign in again.", code: "unauthorized" }, { status: 401 });
  if (!(await takeRateSlot(userId, "title", 10))) return NextResponse.json({ error: "Too many requests.", code: "rate_limited" }, { status: 429 });

  const body = (await req.json().catch(() => null)) as { projectId?: unknown; methodId?: unknown; key?: unknown } | null;
  const method = runnableMethod(body?.methodId);
  const key = typeof body?.key === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.key) ? body.key : null;
  if (!isProjectId(body?.projectId) || !method || !key) {
    return NextResponse.json({ error: "The request was incomplete.", code: "bad_request" }, { status: 400 });
  }
  const projectId = body.projectId;
  if (!(await readWorkflow(bearerOf(req), projectId))) {
    return NextResponse.json({ error: "Unknown project.", code: "bad_request" }, { status: 404 });
  }
  const hit = blocked(await allowanceFor(userId));
  if (hit) return NextResponse.json({ error: hit.message, code: hit.kind }, { status: 402 });

  const queued = await enqueueMethodRun({ projectId, owner: userId, methodId: method.id, key, source: "conversation", reason: "Requested again." });
  if (!queued) return NextResponse.json({ error: "The method could not be started. Try again.", code: "server" }, { status: 500 });
  after(() => startRunner(req.nextUrl.origin));
  return NextResponse.json({ queued: true });
}
