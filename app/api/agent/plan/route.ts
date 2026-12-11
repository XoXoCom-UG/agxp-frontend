import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse, after } from "next/server";
import { callerId } from "@/lib/caller-id";
import { ipGate } from "@/lib/ip-gate";
import { allowanceFor, blocked, beginAiCall, settleAiCall, takeRateSlot } from "@/lib/entitlement-server";
import { estimateInputTokens, reserveMicroUsd } from "@/lib/cost";
import { stripMarkerSyntax } from "@/lib/chat-input";
import { MAX_INPUT_CHARS, contextInput, contextSystemPrompt, needsClarification, type QuestionnaireAnswers } from "@/lib/project-context";
import { filterMethods } from "@/lib/method-filter";
import { PLANNER_SYSTEM } from "@/lib/consulting-planner";
import { MAX_PLAN_ATTEMPTS } from "@/lib/plan-validation";
import {
  CONTEXT_MAX_OUTPUT, PLANNER_INPUT_CHARS, PLANNER_MAX_OUTPUT, buildContext, contextContent, emptySpent, planProject,
} from "@/lib/ai-steps";
import { resolveExecution } from "@/lib/dependency-resolver";

/**
 * From what the person wrote to a plan of methods (Ana, 2026-12-10):
 *
 *   1. Project Context Builder — the description or the questionnaire becomes
 *      one ProjectContext (Haiku 5.5, structured output).
 *   2. Rule-based filter — methods that cannot fit are taken out; no model.
 *   3. Consulting Planner — one structured call picks the methods (Sonnet 5.5
 *      with the server-side fallback); every reply is validated, an invalid one
 *      gets ONE corrected retry, then repair or the rules' plan
 *      (lib/plan-validation.ts) — the plan says which, with its issues.
 *   4. Dependency Resolver — the selected methods become waves of research and
 *      method modules that can run in parallel (lib/dependency-resolver.ts).
 *
 * No research and no document here: the reply is the context, the plan, the
 * execution order and, for debugging, what the rules excluded. When the input names no objective at
 * all, it stops after step 1 and returns the one question to ask. When a model
 * call fails, its step falls back (an empty context, the rules' plan) so a
 * project never stops here.
 *
 * Both calls take one lease of kind "title", like the start route: small calls,
 * no migration needed.
 */
export const maxDuration = 120;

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

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return fail(500, "not_configured", "The assistant isn't configured on the server yet.");

  const body = (await req.json().catch(() => null)) as { prompt?: unknown; answers?: unknown } | null;
  const input = contextInput({
    prompt: typeof body?.prompt === "string" ? stripMarkerSyntax(body.prompt) : undefined,
    answers: cleanAnswers(body?.answers),
  });
  if (!input.text) return fail(400, "bad_request", "Write what you want to do first.");
  if (input.text.length > MAX_INPUT_CHARS) {
    return fail(413, "bad_request", `That is too long. Keep it under ${MAX_INPUT_CHARS.toLocaleString("en")} characters.`);
  }

  const allowance = await allowanceFor(userId);
  const hit = blocked(allowance);
  if (hit) return fail(402, hit.kind, hit.message);

  const reserve =
    reserveMicroUsd(estimateInputTokens({ chars: contextSystemPrompt().length + contextContent(input.text).length }), CONTEXT_MAX_OUTPUT) +
    MAX_PLAN_ATTEMPTS * reserveMicroUsd(estimateInputTokens({ chars: PLANNER_SYSTEM.length + PLANNER_INPUT_CHARS }), PLANNER_MAX_OUTPUT);
  const admitted = await beginAiCall(allowance, userId, "title", reserve);
  if ("hit" in admitted) {
    return fail(admitted.status, admitted.status === 429 ? "rate_limited" : admitted.hit.kind, admitted.hit.message);
  }

  const anthropic = new Anthropic({ apiKey });
  const spent = emptySpent();
  try {
    // 1. The context.
    const context = await buildContext(anthropic, input, spent, req.signal);
    if (needsClarification(context)) {
      return NextResponse.json({ context, clarification: context.clarificationQuestion });
    }

    // 2. The rules. 3. The planner, validated: one corrected retry, then repair or the rules' plan.
    const filtered = filterMethods(context);
    const plan = await planProject(anthropic, context, filtered, spent, req.signal);
    if (plan.validation.status !== "valid") {
      console.warn(`[agent/plan] plan ${plan.validation.status} after ${plan.validation.attempts} attempt(s):`,
        plan.validation.issues.filter(i => i.severity === "error").map(i => i.message));
    }

    // 4. The order things run in.
    const execution = resolveExecution(plan.selectedMethods, context);

    return NextResponse.json({ context, plan, execution, excluded: filtered.excluded });
  } catch (err) {
    if (req.signal.aborted) return fail(499, "cancelled", "The request was cancelled.");
    console.error("[agent/plan] failed:", err);
    return fail(500, "server", "Planning the methods failed.");
  } finally {
    after(() => settleAiCall(admitted.lease, spent)
      .catch(err => console.error("[agent/plan] usage not recorded:", err)));
  }
}
