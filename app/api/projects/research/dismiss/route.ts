import { NextRequest, NextResponse, after } from "next/server";
import { callerId } from "@/lib/caller-id";
import { ipGate } from "@/lib/ip-gate";
import { takeRateSlot } from "@/lib/entitlement-server";
import { bearerOf, serviceClient, userClient } from "@/lib/server-db";
import { isProjectId } from "@/lib/conversation-server";
import { dismissFinding } from "@/lib/workflow-server";
import { startRunner } from "@/lib/job-runner";

/** A protected preview runs the queue inside this request (startRunner). */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Marks one research finding as not relevant (the × beside it under a method):
 * it is no longer given to any method, and the methods that read it are
 * written again without it. The finding is read under the caller's own token
 * first, so RLS decides whether it is theirs; only then does the service role
 * write. A finding already dismissed queues nothing again.
 */
export async function POST(req: NextRequest) {
  const crowded = await ipGate(req, "title");
  if (crowded) return crowded;
  const userId = await callerId(req);
  if (!userId) return NextResponse.json({ error: "Your session has expired. Sign in again.", code: "unauthorized" }, { status: 401 });
  if (!(await takeRateSlot(userId, "title", 20))) return NextResponse.json({ error: "Too many requests.", code: "rate_limited" }, { status: 429 });

  const body = (await req.json().catch(() => null)) as { projectId?: unknown; findingId?: unknown } | null;
  const findingId = typeof body?.findingId === "string" && UUID.test(body.findingId) ? body.findingId : null;
  if (!isProjectId(body?.projectId) || !findingId) {
    return NextResponse.json({ error: "The request was incomplete.", code: "bad_request" }, { status: 400 });
  }
  const projectId = body.projectId;
  const mine = userClient(bearerOf(req));
  const { data: finding } = mine
    ? await mine.from("agxp_research_findings").select("id, project_id").eq("id", findingId).eq("project_id", projectId).maybeSingle()
    : { data: null };
  if (!finding) return NextResponse.json({ error: "Unknown finding.", code: "bad_request" }, { status: 404 });
  if (!serviceClient()) return NextResponse.json({ error: "The server is not configured for this yet.", code: "server" }, { status: 503 });

  const queued = await dismissFinding({ projectId, owner: userId, findingId });
  if (queued > 0) after(() => startRunner(req.nextUrl.origin));
  return NextResponse.json({ dismissed: true, rewritten: queued });
}
