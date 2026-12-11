import { NextRequest, NextResponse, after } from "next/server";
import { callerId } from "@/lib/caller-id";
import { ipGate } from "@/lib/ip-gate";
import { allowanceFor, blocked, takeRateSlot } from "@/lib/entitlement-server";
import { stripMarkerSyntax } from "@/lib/chat-input";
import { MAX_INPUT_CHARS, contextInput, type QuestionnaireAnswers } from "@/lib/project-context";
import { startProject, StartRefused } from "@/lib/workflow-server";
import { startRunner } from "@/lib/job-runner";

/** A protected preview runs the queue inside this request (startRunner). */
export const maxDuration = 300;

/**
 * Start (Ana, 2026-12-11: "Refactor the Start workflow"). This request does
 * only what must be certain before the workspace opens, and answers in well
 * under a second:
 *
 *   1. validate the input — and persist it,     2. create the project,
 *   3. set it "Planning",                       4. queue the planning workflow,
 *
 * all four in one transaction (agxp_start_project, migration 0040). Steps
 * 5-13 — context, filter, planner, validation, dependencies, the saved plan,
 * the consultant, the method rows and their jobs — run as durable jobs
 * (lib/job-runner.ts), so the workspace opens at once (step 14) and closing or
 * reloading the browser does not stop them.
 *
 * Idempotent: the browser sends one `key` per prompt. The same key returns the
 * same project — a double click, a network retry or a reload never makes a
 * second one or counts one more against the month.
 */
const hits = new Map<string, number[]>();
function overLimit(userId: string): boolean {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter(t => now - t < 60_000);
  recent.push(now);
  hits.set(userId, recent);
  return recent.length > 10;
}

const fail = (status: number, code: string, error: string) =>
  NextResponse.json({ error, code }, { status });

function cleanAnswers(raw: unknown): QuestionnaireAnswers | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: QuestionnaireAnswers = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^[a-z]{1,20}$/.test(k) && typeof v === "string") out[k] = stripMarkerSyntax(v).slice(0, 1000);
  }
  return out;
}

export async function POST(req: NextRequest) {
  const crowded = await ipGate(req, "title");
  if (crowded) return crowded;

  const userId = await callerId(req);
  if (!userId) return fail(401, "unauthorized", "Your session has expired. Sign in again.");
  if (overLimit(userId) || !(await takeRateSlot(userId, "title", 10))) {
    return fail(429, "rate_limited", "Too many requests.");
  }

  const body = (await req.json().catch(() => null)) as { prompt?: unknown; answers?: unknown; key?: unknown } | null;
  const key = typeof body?.key === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.key) ? body.key : null;
  if (!key) return fail(400, "bad_request", "The request was incomplete. Reload the page and try again.");
  const input = contextInput({
    prompt: typeof body?.prompt === "string" ? stripMarkerSyntax(body.prompt) : undefined,
    answers: cleanAnswers(body?.answers),
  });
  if (!input.text) return fail(400, "bad_request", "Write what you want to do first.");
  if (input.text.length > MAX_INPUT_CHARS) {
    return fail(413, "bad_request", `That is too long. Keep it under ${MAX_INPUT_CHARS.toLocaleString("en")} characters.`);
  }

  // A project nobody can work on is not started: the same refusals as every model call.
  const allowance = await allowanceFor(userId);
  const hit = blocked(allowance);
  if (hit) return fail(402, hit.kind, hit.message);

  try {
    const { projectId, created } = await startProject(userId, key, input);
    // The planning job is in the database already; this starts the runner for it now.
    after(() => startRunner(req.nextUrl.origin));
    return NextResponse.json({ projectId, created }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof StartRefused) {
      return fail(err.code === "quota" || err.code === "invite" ? 402 : 500, err.code, err.message);
    }
    console.error("[projects/start] failed:", err);
    return fail(500, "server", "The project could not be started. Try again.");
  }
}
