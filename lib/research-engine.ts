import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SpentTokens } from "@/lib/entitlement-server";
import { addCall } from "@/lib/cost";
import type { Citation, RawResearch, SearchHit } from "@/lib/research-facts";

/**
 * research-engine.ts — the one place a web search runs (2026-12-17).
 *
 * A provider takes a research request — the domain's system prompt, the
 * project and its questions, how many searches it was granted — and returns
 * what it found, unchecked (lib/research-facts.ts checks it). Anthropic's web
 * search is the only provider; the interface is there so Exa, Tavily or
 * Perplexity can be added later without touching the jobs.
 *
 * Like every model call here, it takes no lease and records nothing: the job
 * runner does that around it, with what `spent` collected — a call that broke
 * still adds what it used, searches included.
 */

export interface ResearchRequest {
  system: string;
  content: string;
  /** Searches granted from the project's budget (agxp_take_searches); never more. */
  maxSearches: number;
  /** ISO 3166-1 alpha-2, when the person named one country: more local results. */
  country?: string;
}

export interface SearchProvider {
  id: string;
  research(req: ResearchRequest, spent: SpentTokens, signal?: AbortSignal): Promise<RawResearch>;
}

/** Sonnet: finding the RIGHT competitors is the point of the research (Ana, 2026-12-10). */
export const RESEARCH_MODEL = "claude-sonnet-5-5";
/**
 * Thinking, the text between searches and the JSON of up to
 * MAX_FINDINGS_PER_DOMAIN findings all count against this. At 8000 a domain
 * with several questions ran out mid-JSON and lost every finding (2026-12-18);
 * a cut-off reply is now also salvaged finding by finding (research-facts.ts).
 */
export const RESEARCH_MAX_OUTPUT = 32000;
/** A long search turn may pause (pause_turn); each continuation is one more request. */
export const RESEARCH_MAX_CONTINUATIONS = 2;

type ServerUsage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
};

export function anthropicSearch(anthropic: Anthropic): SearchProvider {
  return {
    id: "anthropic_web_search",
    async research(req, spent, signal) {
      const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: req.content }];
      const hits: SearchHit[] = [];
      const citations: Citation[] = [];
      const searchErrors: string[] = [];
      const texts: string[] = [];
      let searches = 0;
      let failed = false;
      let error: string | undefined;

      try {
        for (let turn = 0; turn <= RESEARCH_MAX_CONTINUATIONS; turn++) {
          // max_uses counts per request: a continuation may only use what is left of the grant.
          const left = req.maxSearches - searches;
          if (left <= 0 && turn > 0) break;
          const stream = anthropic.beta.messages.stream({
            model: RESEARCH_MODEL,
            max_tokens: RESEARCH_MAX_OUTPUT,
            system: req.system,
            messages,
            tools: [{
              type: "web_search_20260318",
              name: "web_search",
              max_uses: Math.max(1, left),
              ...(req.country ? { user_location: { type: "approximate" as const, country: req.country } } : {}),
            }],
            output_config: { effort: "medium" },
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          }, { signal });

          // Usage as it streams, so a call cut off still counts what it used.
          const call = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: 0 };
          let model: string = RESEARCH_MODEL;
          let final: Anthropic.Beta.BetaMessage | null = null;
          try {
            for await (const event of stream) {
              if (event.type === "message_start") {
                const u = event.message.usage as ServerUsage;
                model = event.message.model || model;
                call.input = u.input_tokens ?? 0;
                call.cacheRead = u.cache_read_input_tokens ?? 0;
                call.cacheWrite = u.cache_creation_input_tokens ?? 0;
              } else if (event.type === "message_delta") {
                const u = event.usage as ServerUsage;
                call.output = Math.max(call.output, u.output_tokens ?? 0);
                call.webSearches = Math.max(call.webSearches, u.server_tool_use?.web_search_requests ?? 0);
                // A delta may carry the final input counts too (fallbacks, server tools).
                if (u.input_tokens) call.input = Math.max(call.input, u.input_tokens);
              }
            }
            final = await stream.finalMessage();
            const u = final.usage as ServerUsage;
            call.input = Math.max(call.input, u.input_tokens ?? 0);
            call.output = Math.max(call.output, u.output_tokens ?? 0);
            call.cacheRead = Math.max(call.cacheRead, u.cache_read_input_tokens ?? 0);
            call.cacheWrite = Math.max(call.cacheWrite, u.cache_creation_input_tokens ?? 0);
            call.webSearches = Math.max(call.webSearches, u.server_tool_use?.web_search_requests ?? 0);
            model = final.model || model;
          } finally {
            addCall(spent, call, model);
            searches += call.webSearches;
          }

          for (const block of final.content) {
            if (block.type === "text") {
              texts.push(block.text);
              for (const c of block.citations ?? []) {
                if (c.type === "web_search_result_location") citations.push({ url: c.url, title: c.title ?? "", citedText: c.cited_text });
              }
            } else if (block.type === "web_search_tool_result") {
              if (Array.isArray(block.content)) {
                for (const r of block.content) hits.push({ url: r.url, title: r.title, pageAge: r.page_age ?? null });
              } else {
                searchErrors.push(block.content.error_code);
              }
            }
          }

          if (final.stop_reason === "refusal") {
            failed = true;
            error = `refused (${final.stop_details?.category ?? "no category"})`;
            break;
          }
          if (final.stop_reason === "max_tokens") console.error(`[research] reply cut off at ${RESEARCH_MAX_OUTPUT} tokens; complete findings are kept`);
          if (final.stop_reason !== "pause_turn") break;
          // Paused mid-turn: send it back unchanged and let it go on.
          messages.push({ role: "assistant", content: final.content as Anthropic.Beta.BetaContentBlockParam[] });
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        failed = true;
        error = err instanceof Error ? err.message : String(err);
        console.error("[research] failed:", err);
      }
      // Every search failed on the provider's side: the research did not happen.
      if (!hits.length && searchErrors.some(e => e === "unavailable" || e === "too_many_requests")) {
        failed = true;
        error = error ?? `search ${searchErrors.join(", ")}`;
      }
      return { text: texts.join("\n"), hits, citations, searches, searchErrors, failed, error };
    },
  };
}

/** The country code for user_location, when the person named exactly one country we know. */
export function countryCode(markets: string[]): string | undefined {
  const codes = [...new Set(markets.map(m => COUNTRIES[m.trim().toLowerCase()]).filter(Boolean))];
  return codes.length === 1 ? codes[0] : undefined;
}

const COUNTRIES: Record<string, string> = {
  deutschland: "DE", germany: "DE", österreich: "AT", oesterreich: "AT", austria: "AT", schweiz: "CH", switzerland: "CH",
  rumänien: "RO", romania: "RO", "românia": "RO", frankreich: "FR", france: "FR", italien: "IT", italy: "IT",
  spanien: "ES", spain: "ES", niederlande: "NL", netherlands: "NL", polen: "PL", poland: "PL",
  "vereinigtes königreich": "GB", "united kingdom": "GB", uk: "GB", grossbritannien: "GB", großbritannien: "GB",
  usa: "US", "united states": "US", "vereinigte staaten": "US",
};
