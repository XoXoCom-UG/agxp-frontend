import { NextRequest, NextResponse, after } from "next/server";
import { callerId } from "@/lib/caller-id";
import { bearerOf } from "@/lib/server-db";
import { isProjectId } from "@/lib/conversation-server";
import { gapCheckDue, hasStaleJobs, readWorkflow } from "@/lib/workflow-server";
import { startRunner } from "@/lib/job-runner";

/** A protected preview runs the queue inside this request (startRunner). */
export const maxDuration = 300;

/**
 * The workflow of one project as its owner may see it: the plan's focus, every
 * method with its status and its validated result, what is
 * still missing (lib/workflow-view.ts). Read under the caller's own token, so
 * a project that is not theirs is simply not found.
 *
 * The workspace reads it when it opens and again whenever Realtime says a row
 * changed. When a job has waited longer than it should, the read also starts a
 * runner — the safety net when a kick was lost, a retry came due or a server died.
 */
export async function GET(req: NextRequest) {
  const userId = await callerId(req);
  if (!userId) return NextResponse.json({ error: "Your session has expired. Sign in again.", code: "unauthorized" }, { status: 401 });
  const projectId = req.nextUrl.searchParams.get("id");
  if (!isProjectId(projectId)) return NextResponse.json({ error: "Unknown project.", code: "bad_request" }, { status: 400 });

  const view = await readWorkflow(bearerOf(req), projectId);
  if (!view) return NextResponse.json({ workflow: null }, { headers: { "Cache-Control": "no-store" } });
  const running = view.status === "planning" || view.status === "running";
  // Every method written but the questionnaire never looked at: queue the check too, and run
  // it here when the app's own kick cannot reach the runner (a protected preview), so the questions come.
  const gapsPending = !!view.questionnaire && !view.questionnaire.rounds.length && !view.questionnaire.checked;
  if (running || gapsPending) {
    after(async () => {
      if ((running && await hasStaleJobs(projectId)) || (gapsPending && await gapCheckDue(projectId))) await startRunner(req.nextUrl.origin);
    });
  }
  return NextResponse.json({ workflow: view }, { headers: { "Cache-Control": "no-store" } });
}
