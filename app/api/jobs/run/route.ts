import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runJobs } from "@/lib/job-runner";
import { RUNNER_HEADER, runnerSecret } from "@/lib/workflow-server";

/**
 * The job runner's door (lib/job-runner.ts). Called by:
 *   - Start, the status read and every finished job (POST), to go on at once.
 * Only with the app's own key (runnerSecret(), derived from the service role
 * key; no cron and no extra secret, 2026-12-11). In development without a
 * service role key, anyone local may call it — and it then has nothing to run.
 *
 * The jobs run to their end inside this request — the response waits for
 * them. Nothing is left running after it; a function that is cut off leaves
 * jobs whose lease runs out and are taken by the next runner.
 */
export const maxDuration = 300;
export const dynamic = "force-dynamic";

function allowed(req: NextRequest): boolean {
  const secret = runnerSecret();
  if (!secret) return process.env.NODE_ENV !== "production";
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function run(req: NextRequest) {
  if (!allowed(req)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  const result = await runJobs(req.nextUrl.origin);
  return NextResponse.json(result, { status: result.error ? 503 : 200, headers: { "Cache-Control": "no-store", [RUNNER_HEADER]: "1" } });
}

export const GET = run;
export const POST = run;
