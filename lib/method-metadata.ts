/**
 * method-metadata.ts — what the unified method registry knows about each
 * method beyond its prompt text (Ana, 2026-12-10, "Unified Method Registry").
 *
 * Two kinds of data, kept apart on purpose:
 *
 *   COPIED  — `description` is the `methods.description` the migrations wrote
 *             (0024, 0028, 0036); lib/method-registry.test.ts reads the SQL and
 *             fails if the two drift.
 *   TAGGED  — situations, goals, stages and inputs are new: the methods never
 *             said them in a form code can read. They come from each method's
 *             own text (its trigger, what its station asks for) and are a
 *             proposal for Ana and Tudor to check, not methodology: they decide
 *             which methods the app OFFERS for a prompt, never what a method does.
 *   AUTHORED — the research questions of the ten category-A methods ask for
 *             exactly the columns the method's table writes, nothing more.
 *
 * The prompt text itself (what the consultant asks, what the document says)
 * is not here: it stays where it was written and the registry points at it.
 */

import type { ResearchAgentId } from "./method-sources.ts";

/* ------------------------------ vocabularies ----------------------------- */

/** What a person's prompt can tell us about their situation. "any" = every project. */
export const SITUATIONS = {
  any: "Every project",
  idea: "Only an idea so far, no business or team yet",
  sell: "Wants to sell, launch or publish a product or service",
  process: "Wants to improve an internal process or way of working",
  software: "Builds software: an app, a platform, a tool",
  ai: "Uses data, machine learning or an AI agent",
  regulated: "Processes personal data or works in a regulated industry",
  people: "Changes how people work: roles, tasks, tools or teams",
  startup: "A young company or founding team with few people",
  enterprise: "An established organisation with many systems and departments",
  running: "The project is already running or live",
} as const;
export type Situation = keyof typeof SITUATIONS;

/** What the person wants to get out of the project. */
export const GOALS = {
  validate: "Find out whether the idea holds up",
  market: "Understand customers, market and competition",
  requirements: "Pin down what exactly has to be built or changed",
  plan: "A plan: steps, phases, people, dates",
  technology: "Choose the technology",
  cost: "Know what it costs",
  risk: "See what could go wrong, and prevent it",
  measure: "Define and measure success",
  adoption: "Bring the people along",
  compliance: "Stay within the rules",
  decide: "Take a decision between options",
} as const;
export type Goal = keyof typeof GOALS;

/** Where in its life a project is when the method is useful. */
export const STAGES = {
  idea: "Idea",
  planning: "Planning",
  building: "Building",
  rollout: "Rollout",
  running: "Running",
} as const;
export type Stage = keyof typeof STAGES;

/**
 * What a method needs to know about the project. The ids are also the
 * placeholders of the research questions ({market}, {idea} …).
 */
export const INPUTS = {
  idea: "What the project is, in one sentence",
  problem: "The problem it solves",
  audience: "Who it is for: customers or users",
  market: "Country or region, and industry",
  goal: "What success looks like",
  "current-state": "How it works today",
  "pain-points": "What hurts today",
  team: "Who works on it: size, roles, skills",
  budget: "The money available",
  timeline: "By when",
  systems: "The IT systems that exist",
  data: "Which data exists, and where",
  "org-size": "Size of the organisation: people, departments",
  stack: "The technology chosen or in use",
  vendors: "External services and providers in use",
  capabilities: "The capabilities the project needs",
  "ai-task": "What the AI is supposed to do",
  features: "The features or scope",
  "live-usage": "Users and numbers from a live product",
  "personal-data": "Whether personal data is processed",
  decision: "An open decision with trade-offs",
  "people-affected": "The roles and teams the change reaches",
  "known-competitors": "Competitors or alternatives the person already knows",
} as const;
export type InputId = keyof typeof INPUTS;

/* ------------------------------- questions ------------------------------- */

/** The shape of what a research question brings back. */
export type AnswerType =
  | "entities"    // companies, products, providers — each one checked on its own page
  | "prices"      // public prices, with currency, billing period, tier and limits
  | "statistics"  // numbers with year, region and who says so
  | "evidence"    // claims about demand, needs or trends, each with a source
  | "rules"       // regulations, with jurisdiction and dates
  | "options";    // technical alternatives with their limits

/** Which pages a question should rely on first. */
export type SourceType = "official" | "authority" | "media" | "research" | "other";

/**
 * How fast an answer goes stale. Prices change monthly, market figures yearly,
 * regulation with its deadlines; a company's existence and offer in between.
 * lib/research-plan.ts turns this into how long a finding may be reused.
 */
export type Freshness = "price" | "market" | "regulation" | "company";

/**
 * One question a method needs the web to answer. German, like every prompt;
 * {input} placeholders are filled from the project before it is asked
 * (lib/research-plan.ts). The answer names exactly what the method's table
 * needs, and the research agent looks up nothing else.
 *
 * `id` is stable ("competitor-benchmark.direct"): a finding keeps the ids of
 * the questions it answers, so question → finding → source → method stays
 * traceable, and another method can ask the same question by id
 * (MethodMeta.reuses) instead of writing a second, slightly different one —
 * that is how SWOT and the Competitor Benchmark share one search.
 */
export interface ResearchQuestion {
  id: string;
  agent: ResearchAgentId;
  question: string;
  answer: string;
  answerType: AnswerType;
  /** A method's result without this answer is preliminary; an optional one only adds. */
  required: boolean;
  /** The project inputs its placeholders name, in order of appearance. */
  inputs: InputId[];
  /** Questions whose answer this one builds on (pricing after discovery). */
  dependsOn: string[];
  sourceTypes: SourceType[];
  freshness: Freshness;
}

/* ------------------------------- the table ------------------------------- */

export interface MethodMeta {
  description: string;
  situations: Situation[];
  goals: Goal[];
  stages: Stage[];
  required: InputId[];
  optional: InputId[];
  /** Other methods whose output this one builds on, as its own text says. */
  dependsOn?: string[];
  questions?: ResearchQuestion[];
  /**
   * Questions of OTHER methods this one is written from, by id: asked once
   * for every method that needs them (a category-B method reusing research).
   */
  reuses?: string[];
}

const w = (x: string) => x.split(" ").filter(Boolean);
/** description | situations | goals | stages | required inputs | optional inputs */
function t(description: string, sit: string, goals: string, stages: string, req: string, opt = "", more: Partial<MethodMeta> = {}): MethodMeta {
  return {
    description,
    situations: w(sit) as Situation[],
    goals: w(goals) as Goal[],
    stages: w(stages) as Stage[],
    required: w(req) as InputId[],
    optional: w(opt) as InputId[],
    ...more,
  };
}

interface QuestionOptions {
  /** The last part of the id; q1, q2 … when not given. */
  key?: string;
  type?: AnswerType;
  required?: boolean;
  dependsOn?: string[];
  sources?: SourceType[];
  freshness?: Freshness;
}

/** The answer type and freshness a domain's questions have unless they say otherwise. */
const DOMAIN_DEFAULTS: Record<ResearchAgentId, { type: AnswerType; freshness: Freshness; sources: SourceType[] }> = {
  competitors: { type: "entities", freshness: "company", sources: ["official"] },
  market: { type: "statistics", freshness: "market", sources: ["research", "authority", "media"] },
  tools: { type: "prices", freshness: "price", sources: ["official"] },
  regulation: { type: "rules", freshness: "regulation", sources: ["authority"] },
};

/** A question as written in the table below; its id is completed once its method is known. */
const q = (agent: ResearchAgentId, question: string, answer: string, o: QuestionOptions = {}): ResearchQuestion => ({
  id: o.key ?? "",
  agent,
  question,
  answer,
  answerType: o.type ?? DOMAIN_DEFAULTS[agent].type,
  required: o.required ?? true,
  inputs: [...new Set([...question.matchAll(/\{([a-z-]+)\}/g)].map(m => m[1] as InputId))],
  dependsOn: o.dependsOn ?? [],
  sourceTypes: o.sources ?? DOMAIN_DEFAULTS[agent].sources,
  freshness: o.freshness ?? DOMAIN_DEFAULTS[agent].freshness,
});

export const METHOD_META: Record<string, MethodMeta> = {
  /* ---- shared by every expertise ---- */
  "Knowledge Check": t("Three quick questions that set the level of everything that follows.",
    "any", "", "idea planning", "", "team"),
  "Lexicon": t("Every foreign term in the document, clustered by topic and explained.",
    "any", "", "idea planning", "idea"),
  "At a Glance": t("The whole case in one table: core problem, description, required knowledge, recommended direction.",
    "any", "decide", "idea planning", "idea", "problem goal"),

  /* ---- A: external research ---- */
  "Competitor Benchmark": t("Compares the idea with 3-5 alternatives on the features that matter to users, and names the white space.",
    "sell idea startup", "market validate", "idea planning", "idea audience market", "problem known-competitors", {
      questions: [
        q("competitors",
          "Welche Unternehmen bieten heute direkt ein Produkt oder einen Dienst wie {idea} für {audience} in {market} an?",
          "Je Anbieter: Name, offizielle Website, Produkt, für wen, und ob es ihn wirklich gibt (eigene Seite gefunden). Nur direkte Wettbewerber.",
          { key: "direct" }),
        q("competitors",
          "Mit welchen indirekten Wettbewerbern und Ersatzlösungen lösen {audience} {problem} heute?",
          "Je Alternative: Name, Website, was sie stattdessen leistet, und ob sie indirekter Wettbewerber oder Ersatzlösung ist.",
          { key: "indirect" }),
        q("competitors",
          "Was bieten diese Anbieter bei den Kriterien, die {audience} wichtig sind, und was kosten sie laut ihrer eigenen Preisseite?",
          "Je Anbieter: die wichtigsten Funktionen; der öffentliche Preis mit Währung, Abrechnungszeitraum, Tarif und Nutzungsgrenzen — oder \"Preis nicht öffentlich\".",
          { key: "offer", type: "prices", freshness: "price", dependsOn: ["competitor-benchmark.direct", "competitor-benchmark.indirect"] }),
        q("competitors",
          "Wie positionieren sich diese Anbieter, und worin unterscheiden sie sich voneinander?",
          "Je Anbieter: die Positionierung in seinen eigenen Worten und das, was ihn abhebt, mit Quelle.",
          { key: "positioning", type: "evidence", required: false, dependsOn: ["competitor-benchmark.direct"] }),
        q("competitors",
          "Gibt es {known-competitors} wirklich, und was bieten sie für {audience}?",
          "Je genanntem Namen: ob er auf einer eigenen offiziellen Seite existiert und was er anbietet. Ohne Beleg: \"nicht bestätigt\".",
          { key: "named", required: false }),
      ],
    }),
  "Market / Opportunity Gaps": t("Market situation against its potential: demand the user does not serve yet.",
    "sell idea startup", "market validate", "idea planning", "idea market", "audience known-competitors", {
      questions: [
        q("market",
          "Wie groß ist der Markt für {idea} in {market}, und wie wächst er?",
          "Marktgröße mit Wert, Währung, Jahr, Region, Methode (Schätzung oder Erhebung) und wer sie angibt; das Wachstum mit Zeitraum. Widersprüchliche Zahlen nebeneinander, nie verrechnet.",
          { key: "size" }),
        q("market",
          "Welche Trends bestimmen den Markt für {idea} in {market} gerade?",
          "Die 3-5 wichtigsten Trends, je mit beobachtbarem Beleg (Zahl, Ereignis, Datum) und Quelle.",
          { key: "trends", type: "evidence" }),
        q("market",
          "Welche Bedürfnisse von {audience} rund um {idea} in {market} bedient heute niemand gut?",
          "Je Lücke: was Kunden suchen oder beklagen, mit Beleg — keine Lücke ohne Quelle.",
          { key: "underserved", type: "evidence" }),
        q("market",
          "Welche Belege gibt es für Nachfrage nach {idea} in {market} (Verkaufszahlen, Umfragen, Suchinteresse)?",
          "Je Beleg: was gemessen wurde, Zahl, Jahr, Region, Quelle. Kein Beleg gefunden: so sagen.",
          { key: "demand", type: "evidence" }),
        q("market",
          "Welche Markteintrittsbarrieren gibt es für {idea} in {market}?",
          "Je Barriere: was sie ist (Kosten, Regeln, Zertifizierung, Vertrieb, Lieferkette), mit Quelle.",
          { key: "barriers", type: "evidence", required: false }),
      ],
    }),
  "Scenario Planning": t("Best, base and worst case for the plan, with early warning signs and responses.",
    "sell startup enterprise", "risk decide", "planning", "idea market", "timeline budget", {
      questions: [
        q("market",
          "Welche Treiber und Unsicherheiten bestimmen in den nächsten 1-3 Jahren den Markt für {idea} in {market} (Nachfrage, Technik, Regeln, Preise)?",
          "Je Treiber: was sich ändert, ein beobachtbares Zeichen mit Zahl oder Ereignis, und die Quelle."),
        // Best, base and worst case need ranges, not only drivers.
        q("market",
          "Welche Prognosen mit Spannen (optimistisch, Basis, pessimistisch) gibt es für Nachfrage und Preise rund um {idea} in {market}?",
          "Je Prognose: Kennzahl, Wert oder Spanne mit Jahr und Region, wer sie erstellt hat und mit welcher Methode — als Schätzung markiert.",
          { key: "forecasts", type: "statistics", required: false }),
      ],
    }),
  "Build / Buy / Partner Matrix": t("Per capability: build it, buy it or partner — scored on cost, time and control.",
    "software ai startup enterprise", "technology cost decide", "planning", "idea capabilities", "budget team known-competitors", {
      questions: [
        q("tools",
          "Welche fertigen Produkte, Dienste oder möglichen Partner decken {capabilities} für {idea} schon ab?",
          "Je Fähigkeit: Name, was es abdeckt, öffentlicher Preis oder \"Preis nicht öffentlich\", Website."),
        // The "Tools und Technologien" table: fit, pro, contra and effort per named option.
        q("tools",
          "Was leisten diese Produkte und Partner für {idea} im Einzelnen: Funktionen, Grenzen und Nachteile, Integrationen und Einführungsaufwand?",
          "Je Option: die wichtigsten Funktionen, Grenzen und Nachteile laut Dokumentation oder unabhängigen Tests, " +
          "vorhandene Integrationen, und der Einführungsaufwand (Dauer, Partner nötig) — mit Quelle.",
          { key: "options", type: "options", dependsOn: ["build-buy-partner-matrix.q1"], sources: ["official", "media", "other"] }),
      ],
    }),
  "Cost Model (TCO)": t("One-time and monthly costs with assumptions, people time included.",
    "software ai startup enterprise", "cost", "planning", "idea", "stack team budget", {
      questions: [
        q("tools",
          "Was kosten die Dienste und Lizenzen, die {idea} braucht ({stack}), öffentlich — einmalig und monatlich?",
          "Je Dienst: Preismodell, Preis mit Einheit (pro Monat, pro Nutzer, pro 1.000 Aufrufe) und Stand der Preisseite."),
        // The one-time costs beside the licences (2026-12-18: the table read "[nicht gefunden]"
        // for setup, migration and training because nothing asked for them). Rarely on a
        // price page, so partner price lists and published benchmarks count, as estimates.
        q("tools",
          "Was kosten Einrichtung, Datenübernahme (z. B. aus Excel oder einem Altsystem) und Schulung für diese Dienste bei {idea}, einmalig?",
          "Je Position (Einrichtung, Migration, Schulung): Onboarding- oder Implementierungspakete der Anbieter mit Preis; " +
          "sonst veröffentlichte Preise oder Tagessätze von Implementierungspartnern oder Richtwerte aus Vergleichsseiten " +
          "und Studien — als Schätzung, mit Spanne, Einheit (pauschal, pro Tag, pro Nutzer) und wer sie angibt. " +
          "Kostenlose Angebote (Selbst-Onboarding, Import-Assistent, Online-Kurse) als 0 mit Quelle.",
          { key: "setup", dependsOn: ["cost-model-tco.q1"], sources: ["official", "media", "research", "other"] }),
      ],
    }),
  "Lean Tech Stack": t("Fastest stack to ship, with the trigger for replacing each choice.",
    "startup software", "technology cost", "planning", "idea", "team budget", {
      questions: [
        q("tools",
          "Welche verwalteten Dienste und Vorlagen eignen sich je Schicht (Frontend, Backend, Daten, Hosting) für ein MVP von {idea}, und ab welcher Nutzung werden sie teuer oder zu eng?",
          "Je Dienst: Schicht, kostenlose Grenze oder Preis, und das Limit, ab dem man wechseln müsste."),
        q("tools",
          "Was kosten diese Dienste im kostenlosen und im kleinsten bezahlten Tarif, und welche Grenzen (Nutzer, Anfragen, Speicher) haben diese Tarife?",
          "Je Dienst und Tarif: Preis mit Einheit, die Grenzen des Tarifs und der Stand der Preisseite.",
          { key: "tiers", dependsOn: ["lean-tech-stack.q1"] }),
      ],
    }),
  "Tech Stack Decisions (ADR)": t("Architecture decision records: what was decided, the alternatives, why, the consequence.",
    "software ai", "technology decide", "planning", "idea", "stack budget", {
      questions: [
        q("tools",
          "Welche Optionen gibt es für die großen Technikentscheidungen von {idea} (Hosting, Datenbank, Framework), und worin unterscheiden sie sich laut Anbieter?",
          "Je Entscheidung mindestens zwei Optionen, je Option Preis und die Grenze, die der Anbieter selbst nennt."),
        // The "Konsequenz" column: what each choice costs later.
        q("tools",
          "Welche Grenzen, Kostenfallen und Wechselaufwände nennen Dokumentation und Erfahrungsberichte für diese Optionen?",
          "Je Option: die Konsequenz (Grenze, Kostensprung, Migrationsaufwand), mit Quelle; Erfahrungsberichte als unbestätigt.",
          { key: "consequences", type: "options", required: false, dependsOn: ["tech-stack-decisions-adr.q1"], sources: ["official", "media", "other"] }),
      ],
    }),
  "Model Options": t("Compares 2-3 technical approaches including a simple baseline.",
    "ai", "technology decide", "planning", "ai-task", "data budget", {
      questions: [
        q("tools",
          "Welche aktuellen KI-Modelle oder fertigen Dienste lösen {ai-task}, und was brauchen und kosten sie?",
          "Je Modell oder Dienst: Anbieter, welche Daten es braucht, Preis je Einheit."),
        // The "Erklärbarkeit" and "Aufwand" columns.
        q("tools",
          "Wie erklärbar sind diese Modelle und Dienste für {ai-task}, wie viele und welche Daten brauchen sie zum Start, und welche Hosting- und Datenschutzoptionen (EU) bieten die Anbieter?",
          "Je Option: Erklärbarkeit (wie Entscheidungen nachvollziehbar sind), Datenbedarf, Aufwand bis zum ersten Ergebnis, " +
          "Hosting-Region und Datenschutzzusagen — mit Quelle.",
          { key: "fit", type: "options", dependsOn: ["model-options.q1"], sources: ["official", "research", "media"] }),
      ],
    }),
  "Vendor Lock-in Check": t("Rates how hard it would be to leave each external service.",
    "software ai enterprise", "risk technology", "planning", "vendors", "stack", {
      questions: [
        q("tools",
          "Wie kommt man von {vendors} wieder weg: Datenexport, Formate, Kündigungsfristen?",
          "Je Anbieter: ob ein Export möglich ist, in welchem Format, und die Kündigungsfrist."),
        // The "Exit-Plan" column needs somewhere to go.
        q("tools",
          "Welche Alternativen zu {vendors} gibt es, und bieten sie Import oder Migrationshilfen von diesen Anbietern?",
          "Je Anbieter 1-3 Alternativen: Name, Website, ob ein Import oder Migrationswerkzeug von diesem Anbieter existiert.",
          { key: "alternatives", type: "entities" }),
      ],
    }),
  "Compliance Check": t("Regulations that apply, the requirement, status and action.",
    "regulated ai enterprise", "compliance risk", "planning", "idea market", "personal-data", {
      questions: [
        q("regulation",
          "Welche Regeln gelten für {idea} in {market}: DSGVO, EU AI Act (Risikoklasse), Aufsicht der Branche?",
          "Je Regel: was sie verlangt und ab wann, mit Gesetzestext oder Behörde als Quelle."),
        q("regulation",
          "Welche branchenspezifischen Regeln, Normen oder Zertifizierungen betreffen {idea} in {market}, und was verlangen sie mit welchen Fristen?",
          "Je Regel oder Norm: wer sie herausgibt, was sie verlangt, ob sie Pflicht oder freiwillig ist, und Fristen — mit Quelle.",
          { key: "industry", required: false, sources: ["authority", "official"] }),
      ],
    }),

  /* ---- B: reuse the research ---- */
  "SWOT": t("Strengths, weaknesses, opportunities and threats of the plan.",
    "sell idea startup", "validate market decide", "idea planning", "idea market", "known-competitors", {
      // The competitors and the market as the two research methods ask for them,
      // asked once for all three; only the threats are its own question.
      reuses: ["competitor-benchmark.direct", "competitor-benchmark.indirect", "market-opportunity-gaps.size", "market-opportunity-gaps.trends"],
      questions: [
        q("market",
          "Welche äußeren Risiken treffen {idea} in {market}: neue Anbieter, Preisdruck, Regeln, Lieferketten?",
          "Je Risiko: was passiert oder angekündigt ist, mit Datum und Quelle.",
          { key: "threats", type: "evidence" }),
      ],
    }),
  "Idea Check": t("Your idea in one sentence: who it is for, which problem it solves, why now and how far it is.",
    "idea sell startup", "validate", "idea", "idea", "audience problem", {
      // Who already does it, how people solve it today, and whether anyone asks for it.
      // "Warum jetzt": where the market is moving.
      reuses: ["competitor-benchmark.direct", "competitor-benchmark.indirect", "market-opportunity-gaps.demand", "market-opportunity-gaps.trends"],
    }),
  "Lean Canvas": t("One-page business model: problem, customer, value, solution, channels, revenue, costs, key metric, advantage.",
    "startup idea sell", "validate market", "idea", "idea audience", "market budget", {
      // The alternatives and their prices (revenue model, unfair advantage) and the market's size: nothing of its own to search.
      // Plus how customers solve the problem today (Problem, Unfair advantage) and what nobody serves (Unique value).
      reuses: ["competitor-benchmark.direct", "competitor-benchmark.indirect", "competitor-benchmark.offer", "market-opportunity-gaps.size", "market-opportunity-gaps.underserved"],
    }),
  "Personas": t("Short profiles of the main user types: context, goal, frustration, reason to return.",
    "sell idea software", "market requirements", "idea planning", "audience", "market", {
      // The frustrations come from what customers are found to miss, not from the model's idea of them.
      reuses: ["market-opportunity-gaps.underserved", "market-opportunity-gaps.demand"],
    }),
  "Jobs-to-be-Done": t("Describes the job the user hires the product for: when, want, so that.",
    "sell idea software", "market validate", "idea planning", "audience problem", "known-competitors",
    // What the user "hires" today: the direct offers and the workarounds.
    { dependsOn: ["Personas"], reuses: ["competitor-benchmark.direct", "competitor-benchmark.indirect"] }),
  "Use-Case Prioritization": t("Rates AI use cases by value, effort and data readiness into Quick Win, Strategic Bet, Later, Drop.",
    "ai enterprise", "decide plan", "planning", "idea data", "market", {
      // The value side: evidence of demand and where the market is moving.
      reuses: ["market-opportunity-gaps.demand", "market-opportunity-gaps.trends"],
    }),
  "AI Use-Case Canvas": t("A one-page card per AI use case: problem, users, data, model idea, value, risk, owner.",
    "ai enterprise", "plan decide", "planning", "ai-task data", "audience"),
  "Risk Register": t("Risks with impact, likelihood and mitigation, focused on the consultant's domain.",
    "any", "risk", "planning", "idea", "market timeline budget"),
  "Governance Model": t("Who decides what, who is consulted, how often, and which rules apply.",
    "enterprise ai regulated", "compliance plan", "planning rollout", "org-size", "personal-data"),
  "Infrastructure Plan": t("Cloud, on-premises or hybrid per layer, with the technology and the reason.",
    "software ai enterprise", "technology cost", "planning", "idea", "stack personal-data"),
  "Data & ML Pipeline": t("Stages from data ingest to model serving and monitoring, with tool, frequency and owner.",
    "ai", "technology", "planning building", "data ai-task", "stack"),
  "Fear & Myth Board": t("Collects fears and myths about the change and answers each honestly.",
    "people", "adoption", "planning rollout", "people-affected"),

  /* ---- C: project context and reasoning ---- */
  "Gap Analysis + Action Plan": t("Current against desired state per dimension, with the gap and a prioritised action plan.",
    "process enterprise idea", "plan decide", "planning", "goal current-state", "market"),
  "Future Headline": t("The user writes the news headline of their success 12 months from now; the agent works backwards.",
    "idea sell startup", "validate measure", "idea", "idea goal", "audience",
    { dependsOn: ["SMART Goals"] }),
  "Consultant-Coach Debate": t("Consultant and Coach argue for and against a key decision, then the user decides.",
    "startup enterprise process", "decide", "planning", "decision", "goal budget"),
  "SMART Goals": t("Goals rewritten until each can be answered with yes or no.",
    "any", "measure plan", "planning", "goal", "timeline budget"),
  "People & Change": t("Who is affected, what worries them, how they are told and trained, and when each group goes live.",
    "people process enterprise", "adoption", "planning rollout", "people-affected", "org-size timeline"),
  "Requirements (User Stories + MoSCoW)": t("User stories with acceptance criteria and a MoSCoW priority.",
    "software process", "requirements", "planning building", "idea audience", "features"),
  "Impact Mapping": t("Links a measurable goal to actors, the behaviour change wanted, and deliverables.",
    "process software sell", "requirements measure", "planning", "goal audience"),
  "Edge Case Hunt": t("Systematically asks what happens in unusual situations, for every must-have story.",
    "software process", "requirements risk", "planning building", "features"),
  "Definition of Done": t("A shared checklist every feature must pass before it counts as done.",
    "software", "plan measure", "building", "features team"),
  "Roadmap": t("Phases with milestones, owners and gates to the next phase.",
    "enterprise ai process", "plan", "planning", "goal timeline", "team budget",
    { dependsOn: ["Use-Case Prioritization"] }),
  "Stakeholder Map": t("Groups by interest and influence, with stance and how to involve them.",
    "enterprise people", "adoption", "planning", "people-affected", "org-size"),
  "Pre-Mortem": t("Assume the project failed in 12 months and ask why; each reason gets a prevention action.",
    "startup enterprise sell", "risk decide", "planning", "idea", "budget timeline market"),
  "OKRs": t("Objectives with 2-3 measurable key results each.",
    "startup enterprise sell", "measure plan", "planning", "goal", "timeline"),
  "Problem Framing": t("Translates a business question into an ML task with input, output and the decision it supports.",
    "ai", "requirements", "planning", "ai-task", "data"),
  "Human-in-the-Loop Design": t("Defines when the AI decides alone, when it suggests, and when a human must decide.",
    "ai regulated", "risk compliance", "planning building", "ai-task", "people-affected personal-data"),
  "Evaluation Metrics": t("Technical model metrics translated into business meaning, with baseline and target.",
    "ai", "measure", "planning building", "ai-task goal", "data"),
  "PoC Experiment Plan": t("Hypothesis, dataset, success threshold, timebox and next step for a proof of concept.",
    "ai", "plan validate", "building", "ai-task data goal", "timeline"),
  "MVP Scope (MoSCoW)": t("Feature list prioritised into Must, Should, Could, Won't for the first release.",
    "software startup sell", "requirements plan", "planning", "idea features", "audience",
    { dependsOn: ["Personas"] }),
  "User Journey": t("Stages the user goes through, with feelings and drop-off risks.",
    "software sell", "requirements", "planning", "audience features"),
  "A/B Test Plan": t("Controlled test of two variants with metric, sample size and decision rule.",
    "software running", "measure validate", "running", "live-usage", "features"),
  "Feature Kill List": t("Features explicitly decided not to build, with the reason.",
    "software startup", "requirements decide", "planning", "features", "budget timeline"),
  "Fake Door Test": t("A button or landing page for a feature that does not exist yet, to measure real interest.",
    "software sell", "validate", "planning building", "features audience", "live-usage"),
  "Retention Hook Map": t("Trigger, action, reward and investment that bring users back.",
    "software sell", "measure", "planning building", "audience features", "live-usage"),
  "Assumption Tests": t("The riskiest assumptions with the cheapest test and the signal that proves or kills them.",
    "idea startup sell", "validate risk", "idea planning", "idea", "audience market"),
  "Architecture Overview": t("Components, their responsibility, technology and who they talk to.",
    "software ai", "technology", "planning", "idea", "systems stack"),
  "Non-Functional Requirements": t("Performance, scalability, security and availability as measurable requirements.",
    "software", "requirements", "planning", "idea audience", "live-usage"),
  "Failure Mode Walkthrough": t("Walks through each component asking what happens when it fails.",
    "software ai", "risk", "planning building", "idea", "stack",
    { dependsOn: ["Architecture Overview"] }),
  "Load Story": t("A concrete story of 10x and 100x usage and what breaks first.",
    "software startup", "risk technology", "planning", "idea audience", "live-usage"),
  "Change Impact": t("What changes in systems, processes and roles, how strongly, and for whom.",
    "enterprise people process", "adoption", "planning", "people-affected current-state", "systems"),
  "MVP Core Loop": t("The smallest repeatable loop a stranger can use without help, with done-criteria per step.",
    "startup software", "requirements", "planning building", "idea audience", "features"),
  "Pivot Triggers": t("Pre-defined signals that mean change direction, with the alternative.",
    "startup sell", "risk measure", "building running", "goal", "live-usage market"),
  "Build-Measure-Learn Milestones": t("Weekly loop of what to build, what to measure and which decision follows.",
    "startup software", "plan measure", "building", "idea goal", "timeline"),
  "Role Matrix": t("How each role's tasks change: today, after the change, and what stays.",
    "people process", "adoption", "planning", "people-affected current-state"),
  "Champion Network": t("Volunteers in each team who try the change first and help colleagues.",
    "people enterprise", "adoption", "rollout", "people-affected org-size"),
  "Training & Communication Plan": t("When which group gets which message or training, through which channel, by whom.",
    "people enterprise", "adoption", "rollout", "people-affected timeline"),
  "Adoption KPIs": t("Usage measures with target, source and deadline.",
    "people software running", "measure adoption", "rollout running", "goal", "live-usage"),
  "First Steps Plan": t("Three steps in time, this week, this month and after: who does what, how long, and how you know it worked.",
    "idea startup", "plan", "idea", "idea", "timeline budget team"),
  "First Small Version": t("The smallest version worth trying first: what must be in it, what can wait and what stays out.",
    "ai idea software", "requirements plan", "idea planning", "idea", "features"),

  /* ---- D: internal company information ---- */
  "As-Is / To-Be": t("Side by side: how things work today and how they should work after the project.",
    "process enterprise", "requirements plan", "planning", "current-state goal", "systems"),
  "Process Mapping": t("Step-by-step To-Be process with roles, inputs and outputs.",
    "process enterprise", "requirements", "planning", "current-state", "people-affected systems"),
  "Pain Point Heatmap": t("Rates pain points by frequency and severity to show where to start.",
    "process", "requirements decide", "planning", "pain-points", "current-state"),
  "Data Mapping": t("Maps every data field the use case needs to its source, owner and quality.",
    "process ai enterprise", "requirements", "planning", "data systems"),
  "Data Readiness": t("Checks whether the data for an AI use case exists, is labelled, good enough and accessible.",
    "ai", "plan risk", "planning", "data", "systems"),
  "Label Audit": t("Checks a sample of training labels for errors and inconsistency.",
    "ai", "risk", "building", "data"),
  "IT Landscape": t("Inventory of the systems the use case touches.",
    "enterprise", "requirements", "planning", "systems"),
  "Integration Blueprint": t("Data flows between systems: from, to, interface, frequency, data.",
    "enterprise software", "technology", "planning", "systems data"),
  "AI Model Register": t("Company-wide list of all AI models and tools in use, with owner and risk level.",
    "enterprise ai regulated", "compliance", "running", "org-size", "systems"),
  "Shadow AI Scan": t("Finds AI tools employees already use without approval.",
    "enterprise ai", "risk compliance", "running", "org-size"),
  "Data Lineage Map": t("Shows where data comes from, how it is transformed and where it ends up.",
    "enterprise regulated ai", "compliance", "planning", "data systems"),
  "Skill-Gap Analysis": t("Skills per group: current against target level and how to close the gap.",
    "people enterprise ai", "adoption plan", "planning", "people-affected", "team"),
  "ADKAR Assessment": t("Awareness, Desire, Knowledge, Ability, Reinforcement per group; finds where the change gets stuck.",
    "people enterprise", "adoption", "planning rollout", "people-affected"),
  "Team Setup": t("Roles, people, ownership and time commitment.",
    "startup", "plan", "planning", "team", "budget"),
  "Hiring Scorecard": t("Defines the next hire by outcomes, not job titles.",
    "startup", "plan", "planning building", "team", "budget"),
  "What the AI Needs": t("The information the AI works with: do you have it, where is it, may you use it, and what is missing.",
    "ai idea", "requirements risk", "idea planning", "ai-task", "data personal-data"),
  "Root Cause Analysis (5 Whys)": t("Asks why repeatedly until reaching a cause the team can act on.",
    "ai process running", "risk decide", "running", "pain-points", "data"),
  "Capability Maturity": t("Rates the organisation 1-5 per dimension against a target level.",
    "enterprise ai people", "plan", "planning", "org-size current-state", "market"),

  /* ---- E: monitoring or later stages (Knowledge Check is C, with the shared ones above) ---- */
  "Transformation Pulse Check": t("A monthly five-question check on progress, energy and blockers.",
    "running enterprise", "measure", "running", "goal", "team"),
  "Weekly Ship Log": t("One line per week: what shipped, what was learned.",
    "startup running", "measure", "running", "team"),
  "Win Wall": t("A visible collection of small wins from the new way of working.",
    "people running", "adoption measure", "running", "people-affected"),
  "Model Card": t("Short fact sheet of a model: purpose, data, performance, limits, owner.",
    "ai running", "compliance measure", "running", "ai-task data"),
  "Tech Debt Log": t("Shortcuts taken on purpose, why, and when to pay them back.",
    "startup software running", "risk", "building running", "stack"),
};

/* ---------------------------- question ids ----------------------------- */

/** The same slug as methodId() in lib/method-registry.ts (which imports this file). */
const slug = (name: string) => name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Every question gets its method's slug in front: "competitor-benchmark.direct", or ".q1" when it has no key.
for (const [name, meta] of Object.entries(METHOD_META)) {
  meta.questions?.forEach((x, i) => { x.id = `${slug(name)}.${x.id || `q${i + 1}`}`; });
}

/** Every research question by id. */
export const RESEARCH_QUESTIONS: Record<string, ResearchQuestion> = Object.fromEntries(
  Object.values(METHOD_META).flatMap(m => m.questions ?? []).map(x => [x.id, x]),
);
