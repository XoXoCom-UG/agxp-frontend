/**
 * method-filter.ts — the rules that run before the planner (Ana, 2026-12-10).
 *
 * Deterministic and cheap: it takes the methods out that cannot fit, and ranks
 * the rest so the planner reads the likeliest first. Two kinds of signal:
 *
 *   HARD — a method is excluded only when its incompatibility is ESTABLISHED:
 *          disabled, not allowed for the account, or a prerequisite the person
 *          contradicted in their own words (a stage they STATED). A stage the
 *          model only inferred never excludes anything.
 *   SOFT — situations, goals and stage that match raise a method's relevance;
 *          nothing that is merely missing lowers a method out of the list.
 *
 * The Lexicon is not offered: it is in every project anyway (ALWAYS_INCLUDED).
 */

import { ALWAYS_INCLUDED, METHOD_REGISTRY, type ConsultingMethod } from "./method-registry.ts";
import type { Stage } from "./method-metadata.ts";
import type { ProjectContext } from "./project-context.ts";

export interface EligibleMethod {
  method: ConsultingMethod;
  /** Higher = a closer fit; used for order, never for exclusion. */
  relevance: number;
  /** Why it scored, for debugging and for the planner's list. */
  signals: string[];
}

export interface ExcludedMethod {
  methodId: string;
  name: string;
  reason: string;
}

export interface FilterResult {
  eligible: EligibleMethod[];
  excluded: ExcludedMethod[];
  /** In every project, whatever the planner picks. */
  alwaysIncluded: ConsultingMethod[];
}

export interface FilterOptions {
  /** Product permissions: a method this returns false for is not offered. */
  allowed?: (m: ConsultingMethod) => boolean;
}

/** A prerequisite: the stages a method needs, with the method's own reason. */
interface Prerequisite {
  stages: Stage[];
  why: string;
}

/**
 * Hard prerequisites, each from the method's own "only if" (its trigger). A
 * method with one is excluded when the person STATED a stage outside it. A
 * method without such a trigger (Tech Debt Log) is only ranked down early on.
 */
export const PREREQUISITES: Record<string, Prerequisite> = {
  "Weekly Ship Log": { stages: ["building", "rollout", "running"], why: "needs a build phase that has started" },
  "Model Card": { stages: ["building", "rollout", "running"], why: "needs a model that has passed its proof of concept" },
  "Transformation Pulse Check": { stages: ["building", "rollout", "running"], why: "needs a transformation already under way" },
  "A/B Test Plan": { stages: ["rollout", "running"], why: "needs live users (a few hundred or more)" },
  "Win Wall": { stages: ["rollout", "running"], why: "needs a change that is already live" },
};

const STAGE_ORDER: Stage[] = ["idea", "planning", "building", "rollout", "running"];

/** Why a method cannot fit this project, or null. Only established facts count. */
export function exclusionReason(m: ConsultingMethod, ctx: ProjectContext, opts: FilterOptions = {}): string | null {
  if (!m.enabled) return "disabled in the registry";
  if (opts.allowed && !opts.allowed(m)) return "not included in this account's plan";
  const pre = PREREQUISITES[m.name];
  if (pre && ctx.stageBasis === "stated" && ctx.projectStage && !pre.stages.includes(ctx.projectStage)) {
    return `${pre.why}; the project is at the "${ctx.projectStage}" stage, as the user said`;
  }
  return null;
}

/** How well a method fits, from soft signals only. */
export function relevanceOf(m: ConsultingMethod, ctx: ProjectContext): { relevance: number; signals: string[] } {
  let relevance = 0;
  const signals: string[] = [];

  for (const s of ctx.situations) {
    if (m.applicableSituations.includes(s.id)) {
      relevance += s.basis === "stated" ? 3 : 2;
      signals.push(`situation ${s.id} (${s.basis})`);
    }
  }
  if (m.applicableSituations.includes("any")) { relevance += 1; signals.push("fits any project"); }

  for (const g of ctx.goals) {
    if (m.supportedGoals.includes(g.id)) {
      relevance += g.basis === "stated" ? 3 : 2;
      signals.push(`goal ${g.id} (${g.basis})`);
    }
  }

  if (ctx.projectStage) {
    if (m.projectStages.includes(ctx.projectStage)) {
      relevance += 2;
      signals.push(`stage ${ctx.projectStage}`);
    } else {
      // Soft: a method meant for later is ranked down, not removed.
      const here = STAGE_ORDER.indexOf(ctx.projectStage);
      const earliest = Math.min(...m.projectStages.map(s => STAGE_ORDER.indexOf(s)));
      if (earliest > here) { relevance -= 2; signals.push(`for a later stage (${m.projectStages.join(", ")})`); }
    }
  }

  const known = m.requiredInputs.filter(i => ctx.providedInputs.includes(i)).length;
  if (known) { relevance += 1; signals.push(`${known}/${m.requiredInputs.length} inputs given`); }

  return { relevance, signals };
}

export function filterMethods(ctx: ProjectContext, opts: FilterOptions = {}): FilterResult {
  const eligible: EligibleMethod[] = [];
  const excluded: ExcludedMethod[] = [];
  const alwaysIncluded: ConsultingMethod[] = [];
  const order = Object.keys(METHOD_REGISTRY);

  for (const m of Object.values(METHOD_REGISTRY)) {
    if (ALWAYS_INCLUDED.includes(m.name)) { if (m.enabled) alwaysIncluded.push(m); continue; }
    const reason = exclusionReason(m, ctx, opts);
    if (reason) { excluded.push({ methodId: m.id, name: m.name, reason }); continue; }
    eligible.push({ method: m, ...relevanceOf(m, ctx) });
  }

  eligible.sort((a, b) => b.relevance - a.relevance || order.indexOf(a.method.name) - order.indexOf(b.method.name));
  return { eligible, excluded, alwaysIncluded };
}
