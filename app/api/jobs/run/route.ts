import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runJobs } from "@/lib/job-runner";
import { runnerSecret } from "@/lib/workflow-server";

/**
 * The job runner's door (lib/job-runner.ts). Called by:
 *   - Start, the status read and every finished job (POST), to go on at once;
 *   - a cron every minute (GET) — Vercel Cron sends `Authorization: Bearer
 *     $CRON_SECRET` by itself; supabase/schedule_job_runner.sql does the same
 *     from the database with pg_cron + pg_net.
 * Only with that secret. In development, without one set, anyone local may
 * call it.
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
  return NextResponse.json(result, { status: result.error ? 503 : 200, headers: { "Cache-Control": "no-store" } });
}

export const GET = run;
export const POST = run;
