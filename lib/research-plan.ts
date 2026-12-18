/**
 * research-plan.ts — which web research a project needs, decided without a
 * model (2026-12-17, "Research Question Optimizer"; Ana: deterministic first,
 * a model only where it adds something).
 *
 * The selected methods say what they need as questions (lib/method-metadata.ts,
 * each with a stable id). This file:
 *
 *   1. collects the questions of the selected methods that do research
 *      (RESEARCH_METHODS — every method that needs a research domain);
 *   2. fills their {placeholders} from the project context — a value the person
 *      did not state is named as an assumption, a value nobody knows stays
 *      unknown and is said to be unknown, never invented;
 *   3. removes duplicates: the same question id asked by several methods (SWOT
 *      reusing the Competitor Benchmark's questions) and the same filled-in text
 *      under two ids become ONE task that remembers every question and method;
 *   4. groups the tasks by research domain — one research job per domain, so
 *      competitor discovery and competitor prices are one call that searches
 *      several times, not two calls that pay for the same context twice;
 *   5. leaves out what this project already researched with the same question
 *      and that is still fresh (price 30 days, market 180, regulation 90,
 *      company 90);
 *   6. orders by what matters (required questions of essential methods first)
 *      and hands out the project's search budget across the domains.
 *
 * What it returns is a plan; the job runner turns each domain into a job and
 * agxp_take_searches() (migration 0043) grants the searches atomically, so the
 * domains running at once can never together exceed the budget.
 *
 * Pure: no database, no model, no clock unless one is passed in. Tested in
 * lib/research-plan.test.ts.
 */

import { METHOD_RESEARCH, RESEARCH_AGENT_IDS, type ResearchAgentId } from "./method-sources.ts";
import type { Freshness, InputId, ResearchQuestion, AnswerType, SourceType } from "./method-metadata.ts";
import type { ConsultingMethod } from "./method-registry.ts";
import type { ProjectContext } from "./project-context.ts";

/**
 * The methods whose questions start web research: every method that NEEDS a
 * research domain (METHOD_RESEARCH `needs`) — the ten category-A methods and
 * the category-B methods that are written from their findings through reused
 * questions (SWOT, Lean Canvas, Idea Check, Personas, Jobs-to-be-Done,
 * Use-Case Prioritization). The pilot (2026-12-17) had four; Ana, 2026-12-18:
 * "add everything that needs research". A method that only `uses` a domain
 * reads what the others found and starts no search of its own.
 */
export const RESEARCH_METHODS: string[] = Object.entries(METHOD_RESEARCH)
  .filter(([, r]) => r.needs.length > 0)
  .map(([name]) => name);

/**
 * Web searches per project, all domains together. The meeting of 2026-12-11
 * said 10-20 for the pilot, and the pilot's two domains alone took 15 of 16;
 * with every research method on (2026-12-18) a typical startup project plans
 * four domains and, with the questions added that day so every column of a
 * method has research behind it, wants 28; a technical project 15. 32 covers
 * both (all sixteen research methods at once want 34). One search costs a cent plus the tokens its results add
 * (lib/cost.ts). RESEARCH_SEARCH_BUDGET overrides it, within 0..40.
 */
export const DEFAULT_SEARCH_BUDGET = 32;
export const MAX_SEARCH_BUDGET = 40;

export function searchBudget(env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {}): number {
  const n = Number(env.RESEARCH_SEARCH_BUDGET);
  return Number.isFinite(n) && env.RESEARCH_SEARCH_BUDGET !== "" && env.RESEARCH_SEARCH_BUDGET !== undefined
    ? Math.max(0, Math.min(MAX_SEARCH_BUDGET, Math.floor(n)))
    : DEFAULT_SEARCH_BUDGET;
}

/**
 * One domain asks for at least this many searches when it runs at all, and at
 * most this many. 12 (it was 8): with every research method on, the tools
 * domain alone can carry 7-9 required questions, two searches each.
 */
export const MIN_DOMAIN_SEARCHES = 2;
export const MAX_DOMAIN_SEARCHES = 12;

/** How long a finding may be reused before it is looked up again. */
export const FRESHNESS_DAYS: Record<Freshness, number> = { price: 30, market: 180, regulation: 90, company: 90 };

/* --------------------------------- filling --------------------------------- */

/** How a placeholder was filled. */
export interface Filled {
  text: string;
  /** Inputs filled with a value the person did not state: named in the prompt as assumptions. */
  assumed: { input: InputId; value: string }[];
  /** Inputs nobody knows: the question is asked without them, and says so. */
  unknown: InputId[];
}

/** What stands in a question for an input nobody knows. German, like the questions. */
const UNKNOWN_TEXT: Partial<Record<InputId, string>> = {
  market: "dem Zielmarkt (nicht angegeben)",
  audience: "der Zielgruppe (nicht angegeben)",
  problem: "das Problem (nicht angegeben)",
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const join = (xs: (string | undefined | null)[]) => xs.map(x => (x ?? "").trim()).filter(Boolean).join(", ");

/**
 * The project's value for one input, whether the person stated it, and whether
 * part of it is missing (a market with an industry but no region).
 */
export function inputValue(ctx: ProjectContext, id: InputId): { value: string; stated: boolean; partial?: boolean } {
  const stated = ctx.providedInputs.includes(id);
  const fromFacts = join(ctx.knownFacts.filter(f => f.field === id).map(f => f.statement));
  let value = fromFacts;
  if (!value) {
    switch (id) {
      case "idea": value = ctx.primaryGoal || firstSentence(ctx.description); break;
      case "problem": value = join(ctx.challenges.slice(0, 2)) || join(ctx.identifiedNeeds.slice(0, 2)); break;
      case "audience": value = ctx.targetAudience ?? ""; break;
      case "market":
        // Country or region, and industry. Without a region the market is only half known, and the question says so.
        if (!ctx.targetMarkets.length && ctx.industries.length) {
          return { value: `${join(ctx.industries)} (Region nicht angegeben)`, stated: false, partial: true };
        }
        value = join([join(ctx.targetMarkets), join(ctx.industries)]);
        break;
      case "stack": case "systems": value = join(ctx.existingSystems); break;
      case "vendors": value = join(ctx.existingProducts); break;
      default: value = "";
    }
  }
  // The idea is always "stated": it is what the person wrote, in whatever words.
  return { value: clip(value.replace(/\s+/g, " ").trim(), 200), stated: stated || (id === "idea" && !!value) };
}

function firstSentence(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  const m = t.match(/^(.{20,200}?[.!?])(\s|$)/);
  return m ? m[1] : t.slice(0, 200);
}

/**
 * Fills a question's placeholders from the project. Returns null when an
 * OPTIONAL question names an input nobody knows (asking "Gibt es {known-
 * competitors} wirklich?" without names makes no sense).
 */
export function fillQuestion(q: ResearchQuestion, ctx: ProjectContext): Filled | null {
  const assumed: Filled["assumed"] = [];
  const unknown: InputId[] = [];
  for (const id of q.inputs) {
    const { value, stated, partial } = inputValue(ctx, id);
    if (!value || partial) unknown.push(id);
    else if (!stated) assumed.push({ input: id, value });
  }
  // An optional question about something nobody named is not asked at all.
  if (!q.required && q.inputs.some(id => !inputValue(ctx, id).value)) return null;
  const text = q.question.replace(/\{([a-z-]+)\}/g, (_, id: InputId) => {
    const { value } = inputValue(ctx, id);
    return value || UNKNOWN_TEXT[id] || "(nicht angegeben)";
  });
  return { text, assumed, unknown };
}

/* --------------------------------- the plan -------------------------------- */

export interface ResearchTask {
  /** The first question id it answers: the task's own id. */
  id: string;
  /** Every question id it answers (one id, or several with the same filled text). */
  questionIds: string[];
  agent: ResearchAgentId;
  /** The question with the project filled in. */
  text: string;
  answer: string;
  answerType: AnswerType;
  required: boolean;
  /** The selected methods (registry ids) that need its answer. */
  methods: string[];
  /** Other tasks of the same domain it builds on (asked in the same call, after them). */
  dependsOn: string[];
  sourceTypes: SourceType[];
  freshness: Freshness;
  assumed: Filled["assumed"];
  unknown: InputId[];
  /** Same question, same project values = same fingerprint: how "already researched" is recognised. */
  fingerprint: string;
  /** "essential" when an essential method needs it. */
  priority: "essential" | "supporting";
}

export interface DomainPlan {
  agent: ResearchAgentId;
  tasks: ResearchTask[];
  /** The methods (registry ids) that wait for this domain. */
  methods: string[];
  /** Searches this domain asks for (what it is granted may be less). */
  searches: number;
  /** Of every task, sorted: the research to run again when it changes. */
  fingerprint: string;
  /** Other domains whose answers its questions build on. */
  dependsOn: ResearchAgentId[];
  priority: "essential" | "supporting";
}

export interface SkippedQuestion {
  questionId: string;
  reason: "fresh" | "unknown-input" | "budget";
}

export interface ResearchPlan {
  domains: DomainPlan[];
  skipped: SkippedQuestion[];
  budget: number;
  allocated: number;
}

/** What the project already researched, per question fingerprint. */
export interface ExistingResearch {
  fingerprint: string;
  /** When the domain run that answered it finished (ISO). */
  answeredAt: string;
  freshness: Freshness;
}

export interface PlanInput {
  context: ProjectContext;
  /** The selected methods with their priority. */
  methods: { method: ConsultingMethod; priority: "essential" | "supporting" }[];
  /** Answered questions of this project, by fingerprint. */
  existing?: ExistingResearch[];
  /** Searches left in the project's budget (budget − already reserved). */
  searchesLeft: number;
  /** Total budget, for the report. */
  budget?: number;
  /** "now", for freshness; tests pass a fixed date. */
  now?: Date;
  /** Which methods may start research; RESEARCH_METHODS when absent. */
  enabled?: string[];
}

/** FNV-1a, twice with different seeds: a stable 16-hex fingerprint without node:crypto. */
export function fingerprintOf(s: string): string {
  const h = (seed: number) => {
    let x = seed >>> 0;
    for (let i = 0; i < s.length; i++) {
      x ^= s.charCodeAt(i);
      x = Math.imul(x, 0x01000193) >>> 0;
    }
    return x.toString(16).padStart(8, "0");
  };
  return h(0x811c9dc5) + h(0x6b2c8a3d);
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[?.!]+$/, "").trim();

/** Does a method start web research, in this phase? */
export function researchEnabledFor(m: ConsultingMethod, enabled: string[] = RESEARCH_METHODS): boolean {
  return enabled.includes(m.name) && m.researchQuestions.length > 0;
}

export function planResearch(input: PlanInput): ResearchPlan {
  const enabled = input.enabled ?? RESEARCH_METHODS;
  const now = (input.now ?? new Date()).getTime();
  const budget = input.budget ?? input.searchesLeft;
  const skipped: SkippedQuestion[] = [];

  // 1-3. Collect, fill, merge by id and by filled text.
  const byId = new Map<string, ResearchTask>();
  const byText = new Map<string, ResearchTask>();
  for (const { method, priority } of input.methods) {
    if (!researchEnabledFor(method, enabled)) continue;
    for (const q of method.researchQuestions) {
      const known = byId.get(q.id);
      if (known) {
        if (!known.methods.includes(method.id)) known.methods.push(method.id);
        if (priority === "essential") known.priority = "essential";
        continue;
      }
      const filled = fillQuestion(q, input.context);
      if (!filled) { skipped.push({ questionId: q.id, reason: "unknown-input" }); continue; }
      const key = `${q.agent}|${norm(filled.text)}`;
      const same = byText.get(key);
      if (same) {
        same.questionIds.push(q.id);
        if (!same.methods.includes(method.id)) same.methods.push(method.id);
        if (q.required) same.required = true;
        if (priority === "essential") same.priority = "essential";
        byId.set(q.id, same);
        continue;
      }
      const task: ResearchTask = {
        id: q.id,
        questionIds: [q.id],
        agent: q.agent,
        text: filled.text,
        answer: q.answer,
        answerType: q.answerType,
        required: q.required,
        methods: [method.id],
        dependsOn: q.dependsOn,
        sourceTypes: q.sourceTypes,
        freshness: q.freshness,
        assumed: filled.assumed,
        unknown: filled.unknown,
        fingerprint: fingerprintOf(`${q.agent}|${norm(filled.text)}|${q.answer}`),
        priority,
      };
      byId.set(q.id, task);
      byText.set(key, task);
    }
  }
  const tasks = [...new Set(byId.values())];

  // 5. Already researched with the same question, and still fresh.
  const fresh = new Map((input.existing ?? []).map(e => [e.fingerprint, e]));
  const open = tasks.filter(t => {
    const e = fresh.get(t.fingerprint);
    if (!e) return true;
    const age = (now - new Date(e.answeredAt).getTime()) / 86_400_000;
    if (Number.isFinite(age) && age >= 0 && age <= FRESHNESS_DAYS[t.freshness]) {
      skipped.push({ questionId: t.id, reason: "fresh" });
      return false;
    }
    return true;
  });

  // A task's dependency on a task that is not asked (fresh, or skipped) is satisfied.
  const asked = new Set(open.flatMap(t => t.questionIds));
  for (const t of open) t.dependsOn = t.dependsOn.filter(d => asked.has(d) && !t.questionIds.includes(d));

  // 4. By domain, in a fixed order; inside a domain, what others build on first, then by importance.
  const domains: DomainPlan[] = [];
  for (const agent of RESEARCH_AGENT_IDS) {
    const mine = order(open.filter(t => t.agent === agent));
    if (!mine.length) continue;
    const priority = mine.some(t => t.priority === "essential") ? "essential" : "supporting";
    const other = new Set<ResearchAgentId>();
    for (const t of mine) for (const d of t.dependsOn) {
      const dep = open.find(x => x.questionIds.includes(d));
      if (dep && dep.agent !== agent) other.add(dep.agent);
    }
    domains.push({
      agent,
      tasks: mine,
      methods: [...new Set(mine.flatMap(t => t.methods))],
      searches: 0,
      fingerprint: fingerprintOf(mine.map(t => t.fingerprint).sort().join(",")),
      dependsOn: [...other],
      priority,
    });
  }

  // 6. The budget: what each domain wants, cut down to what is left, essential domains first.
  let left = Math.max(0, Math.floor(input.searchesLeft));
  const want = (d: DomainPlan) => Math.min(MAX_DOMAIN_SEARCHES,
    Math.max(MIN_DOMAIN_SEARCHES, d.tasks.reduce((n, t) => n + (t.required ? 2 : 1), 0)));
  const ranked = [...domains].sort((a, b) => (a.priority === b.priority ? 0 : a.priority === "essential" ? -1 : 1));
  // First a floor for every domain, then the rest by want: no domain starves another entirely.
  for (const d of ranked) {
    const floor = Math.min(MIN_DOMAIN_SEARCHES, want(d), left);
    d.searches = floor;
    left -= floor;
  }
  // Then what is left, in proportion to what each domain still wants (largest
  // remainder), so a tight budget thins every domain a little instead of
  // filling the first and leaving the last with its floor (2026-12-18: tools
  // got 3 searches for 12 questions while market got all 12 it wanted).
  const extra = ranked.map(d => want(d) - d.searches);
  const total = extra.reduce((a, b) => a + b, 0);
  if (total > 0 && left > 0) {
    const share = Math.min(left, total);
    const exact = extra.map(e => (e * share) / total);
    const given = exact.map(Math.floor);
    let rest = share - given.reduce((a, b) => a + b, 0);
    const byRemainder = exact.map((x, i) => ({ i, r: x - given[i] })).sort((a, b) => b.r - a.r || a.i - b.i);
    for (const { i } of byRemainder) { if (rest <= 0) break; if (given[i] < extra[i]) { given[i]++; rest--; } }
    ranked.forEach((d, i) => { d.searches += given[i]; });
    left -= given.reduce((a, b) => a + b, 0);
  }
  // A domain with no search left drops out; its questions are reported, its methods run without it.
  for (const d of domains.filter(x => x.searches === 0)) {
    for (const t of d.tasks) skipped.push({ questionId: t.id, reason: "budget" });
  }
  const running = domains.filter(d => d.searches > 0);
  return { domains: running, skipped, budget, allocated: running.reduce((n, d) => n + d.searches, 0) };
}

/** Required before optional, essential before supporting, and a task after those it builds on. */
function order(tasks: ResearchTask[]): ResearchTask[] {
  const rank = (t: ResearchTask) => (t.required ? 0 : 2) + (t.priority === "essential" ? 0 : 1);
  const sorted = [...tasks].sort((a, b) => rank(a) - rank(b));
  const out: ResearchTask[] = [];
  const placed = new Set<string>();
  const visit = (t: ResearchTask, seen: Set<string>) => {
    if (placed.has(t.id) || seen.has(t.id)) return;
    seen.add(t.id);
    for (const d of t.dependsOn) {
      const dep = sorted.find(x => x.questionIds.includes(d));
      if (dep) visit(dep, seen);
    }
    placed.add(t.id);
    out.push(t);
  };
  for (const t of sorted) visit(t, new Set());
  return out;
}

/** The research a method is written from: the tasks that carry one of its questions. */
export function tasksForMethod(methodId: string, domains: Pick<DomainPlan, "tasks">[]): ResearchTask[] {
  return domains.flatMap(d => d.tasks).filter(t => t.methods.includes(methodId));
}
