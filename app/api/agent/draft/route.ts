import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse, after } from "next/server";
import { callerId } from "@/lib/caller-id";
import { ipGate } from "@/lib/ip-gate";
import { allowanceFor, blocked, beginAiCall, settleAiCall, takeRateSlot, type SpentTokens } from "@/lib/entitlement-server";
import { costMicroUsd, estimateInputTokens, reserveMicroUsd } from "@/lib/cost";
import { stripMarkerSyntax, cleanKind } from "@/lib/chat-input";
import { deliverableFor, documentDraftPrompt } from "@/lib/deliverables";
import { cleanUpstream, methodModulePrompt, moduleRefusal, runnableMethod, upstreamForPrompt } from "@/lib/method-modules";

/**
 * The first draft of every method (meeting 2026-11-20): started by the Prompt
 * Pad as soon as the consultant is chosen, so it is ready when the person
 * presses Start. Same shape as /api/agent/start and metered the same way — the
 * "title" lease kind and rate bucket, because the lease table only knows 'chat'
 * and 'title' (migration 0021) and this is a small call at the same price.
 *
 * With a `methodId` (2026-12-10) it runs ONE method module instead of the whole
 * document (lib/method-modules.ts): that method's own instructions and
 * sections, plus the results of the methods it builds on (`upstream`). This is
 * the controlled way the consultant and the execution plan invoke a method:
 * the id must be a known, enabled registry method, and one the person's stated
 * stage rules out is refused (409).
 */
// A whole document of up to 17 sections, streamed; the lease (migration 0021) outlives this anyway.
export const maxDuration = 300;

const MODEL = "claude-haiku-5-5";
const MAX_PROMPT_CHARS = 6000;
// The whole document, every section with its visual block, of the longest agenda.
const MAX_OUTPUT_TOKENS = 9000;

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

export async function POST(req: NextRequest) {
  const crowded = await ipGate(req, "title");
  if (crowded) return crowded;

  const userId = await callerId(req);
  if (!userId) return fail(401, "unauthorized", "Your session has expired. Sign in again.");
  if (overLimit(userId) || !(await takeRateSlot(userId, "title", 10))) {
    return fail(429, "rate_limited", "Too many requests.");
  }

  const body = (await req.json().catch(() => null)) as
    | { prompt?: unknown; kind?: unknown; methodId?: unknown; upstream?: unknown; stage?: { projectStage?: unknown; stageBasis?: unknown } }
    | null;
  const prompt = typeof body?.prompt === "string" ? stripMarkerSyntax(body.prompt).trim() : "";
  if (!prompt) return fail(400, "bad_request", "Write what you want to do first.");
  if (prompt.length > MAX_PROMPT_CHARS) {
    return fail(413, "bad_request", `That is too long. Keep it under ${MAX_PROMPT_CHARS.toLocaleString("en")} characters.`);
  }
  // The consultant's own document; an unknown type is the role's default.
  const method = body?.methodId === undefined ? null : runnableMethod(body.methodId);
  if (body?.methodId !== undefined && !method) return fail(404, "bad_request", "Unknown method.");
  const refusal = method ? moduleRefusal(method, body?.stage) : null;
  if (refusal) return fail(409, "not_applicable", `This method does not fit the project yet: ${refusal}.`);
  const deliverable = deliverableFor("consultant", cleanKind(typeof body?.kind === "string" ? body.kind : "") || null);

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return fail(500, "not_configured", "The assistant isn't configured on the server yet.");

  const allowance = await allowanceFor(userId);
  const hit = blocked(allowance);
  if (hit) return fail(402, hit.kind, hit.message);

  const system = method ? methodModulePrompt(method) : documentDraftPrompt(deliverable);
  const content =
    `Anfrage des Nutzers:\n\n${prompt}` +
    (method ? upstreamForPrompt(cleanUpstream(method, body?.upstream)) : "");
  const reserve = 2 * reserveMicroUsd(estimateInputTokens({ chars: system.length + content.length }), MAX_OUTPUT_TOKENS);
  const admitted = await beginAiCall(allowance, userId, "title", reserve);
  if ("hit" in admitted) {
    return fail(admitted.status, admitted.status === 429 ? "rate_limited" : admitted.hit.kind, admitted.hit.message);
  }

  /*
   * Streamed (2026-12-04): a whole document takes too long to wait for in one
   * piece — the panel sat on its placeholder until the platform cut the
   * function off. The text goes out as it is written, plain, like the chat;
   * the browser cuts it into sections (lib/method-draft.ts parseDocumentDraft)
   * as they arrive. The lease is settled when the stream ends, aborted or not.
   */
  const anthropic = new Anthropic({ apiKey });
  const stream = anthropic.messages.stream({
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    system,
    messages: [{ role: "user", content }],
  });
  const encoder = new TextEncoder();
  let cancelled = false;
  let settled!: () => void;
  const finished = new Promise<void>(resolve => { settled = resolve; });
  after(() => finished);

  const out = new ReadableStream<Uint8Array>({
    async start(controller) {
      const usage: SpentTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      let sent = 0;
      try {
        for await (const event of stream) {
          if (event.type === "message_start") {
            const u = event.message.usage;
            usage.input = u.input_tokens ?? 0;
            usage.cacheRead = u.cache_read_input_tokens ?? 0;
            usage.cacheWrite = u.cache_creation_input_tokens ?? 0;
          } else if (event.type === "message_delta") {
            usage.output = Math.max(usage.output, event.usage.output_tokens ?? 0);
          } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            sent += event.delta.text.length;
            try { controller.enqueue(encoder.encode(event.delta.text)); } catch { /* the reader is gone */ }
          }
        }
      } catch (err) {
        if (!cancelled) console.error("[agent/draft] stream failed:", err);
      } finally {
        usage.output = Math.max(usage.output, Math.ceil(sent / 3));
        usage.microUsd = costMicroUsd(usage, MODEL);
        try { controller.close(); } catch { /* already cancelled */ }
        try { await settleAiCall(admitted.lease, usage); }
        catch (err) { console.error("[agent/draft] usage not recorded:", err); }
        finally { settled(); }
      }
    },
    cancel() {
      cancelled = true;
      stream.abort();
    },
  });

  return new Response(out, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
