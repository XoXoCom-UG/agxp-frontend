/**
 * method-registry.ts — every consulting method in one place (Ana, 2026-12-10:
 * "there are no more consulting types, there are only methods").
 *
 * Until now a method existed only inside a consultant type: its question
 * (the station) and its part of the document (the section) sat in that type's
 * document, and the same method looked different from one type to the next.
 * The registry is the one list of all of them, by the name the catalog and the
 * `methods` table use, as a ConsultingMethod (below): what it asks and what it
 * writes, its description, its category A-E and research, the situations,
 * goals, stages and inputs it fits (lib/method-metadata.ts), and the consultant
 * types that have it — now expertise profiles, not containers.
 *
 * The text is taken from one HOME document per method — where the method is
 * fullest — and not written twice; lib/method-registry.test.ts checks that
 * every catalog method is here and that every station and section it names
 * really exists in its home. Choosing methods from a prompt, and building the
 * interview and the document from the chosen ones, is the next step; this file
 * is what those will read.
 *
 * Not methods, so not here: the opening "Starting point" questions and the
 * Management Summary / Next Steps sections every document shares
 * (lib/deliverable-parts.ts).
 */

import { TYPE_CATALOG } from "./agent-types.ts";
import { CONSULTANT_DELIVERABLES } from "./deliverables.ts";
import { METHOD_RESEARCH, type MethodSource, type ResearchAgentId } from "./method-sources.ts";
import { METHOD_META, RESEARCH_QUESTIONS, type Goal, type InputId, type ResearchQuestion, type Situation, type Stage } from "./method-metadata.ts";
import type { DocSection, Station } from "./deliverable-parts.ts";

/** Where a method's text lives: its home document, its station labels, its section titles. */
interface Source {
  home: string;
  stations: string[];
  sections: string[];
}

const s = (home: string, stations: string[], sections: string[]): Source => ({ home, stations, sections });

export const METHOD_SOURCES: Record<string, Source> = {
  // Shared by every type
  "Knowledge Check": s("strategy", ["Knowledge check"], ["Wissensstand"]),
  "Lexicon": s("strategy", [], ["Lexikon"]),
  "At a Glance": s("strategy", [], ["Auf einen Blick"]),

  // Strategy Consultant
  "Gap Analysis + Action Plan": s("business-analyst", ["Gaps & actions"], ["Gap-Analyse und Aktionsplan"]),
  "Build / Buy / Partner Matrix": s("strategy", ["Build, buy or partner"], ["Build / Buy / Partner", "Tools und Technologien"]),
  "SWOT": s("strategy", [], ["SWOT"]),
  "Market / Opportunity Gaps": s("strategy", ["Market & opportunity"], ["Markt- und Chancenlücken"]),
  "Competitor Benchmark": s("strategy", ["Competitors"], ["Wettbewerber-Benchmark"]),
  "Scenario Planning": s("strategy", ["Scenarios"], ["Szenarien"]),
  "Future Headline": s("strategy", ["Future headline"], ["Schlagzeile aus der Zukunft"]),
  "Consultant-Coach Debate": s("strategy", ["Decision debate"], ["Streitgespräch Pro und Contra"]),
  "SMART Goals": s("strategy", ["Target state & goals", "Success metrics"], ["SMART-Ziele", "Erfolgsmessung"]),
  "People & Change": s("strategy", ["People & change"], ["Menschen und Veränderung"]),

  // Business Analyst
  "As-Is / To-Be": s("business-analyst", ["As-is / to-be"], ["As-Is / To-Be"]),
  "Requirements (User Stories + MoSCoW)": s("business-analyst", ["Requirements"], ["Anforderungen (User Stories + MoSCoW)"]),
  "Impact Mapping": s("business-analyst", ["Impact map"], ["Impact Mapping"]),
  "Process Mapping": s("business-analyst", ["Process map"], ["Prozess-Mapping"]),
  "Pain Point Heatmap": s("business-analyst", ["Pain points"], ["Schmerzpunkt-Heatmap"]),
  "Data Mapping": s("business-analyst", ["Data map"], ["Data Mapping"]),
  "Edge Case Hunt": s("business-analyst", ["Edge cases"], ["Randfälle"]),
  "Definition of Done": s("business-analyst", ["Definition of done"], ["Definition of Done"]),
  "Risk Register": s("business-analyst", ["Risks"], ["Risiko-Register"]),

  // Digital Transformation Manager
  "Capability Maturity": s("transformation", ["Capability maturity"], ["Reifegrad"]),
  "Use-Case Prioritization": s("transformation", ["Use cases"], ["Use-Case-Priorisierung"]),
  "Roadmap": s("transformation", ["Roadmap"], ["Roadmap"]),
  "Governance Model": s("transformation", ["Governance"], ["Governance-Modell"]),
  "Stakeholder Map": s("transformation", ["Stakeholders"], ["Stakeholder-Landkarte"]),
  "AI Use-Case Canvas": s("transformation", ["Use-case canvas"], ["KI-Use-Case-Canvas"]),
  "Transformation Pulse Check": s("transformation", ["Pulse check"], ["Transformations-Puls"]),
  "Pre-Mortem": s("transformation", ["Pre-mortem"], ["Pre-Mortem"]),
  "OKRs": s("transformation", ["OKRs"], ["OKRs"]),

  // Data Scientist
  "Problem Framing": s("data-scientist", ["Problem framing"], ["Problem-Framing"]),
  "Data Readiness": s("data-scientist", ["Data readiness"], ["Datenreife"]),
  "Model Options": s("data-scientist", ["Model options"], ["Modell-Optionen"]),
  "Root Cause Analysis (5 Whys)": s("data-scientist", ["Root cause"], ["Ursachenanalyse (5 Whys)"]),
  "Label Audit": s("data-scientist", ["Label audit"], ["Label-Audit"]),
  "Human-in-the-Loop Design": s("data-scientist", ["Human in the loop"], ["Human-in-the-Loop-Design"]),
  "Model Card": s("data-scientist", ["Model card"], ["Model Card"]),
  "Evaluation Metrics": s("data-scientist", ["Evaluation metrics"], ["Bewertungsmetriken"]),
  "PoC Experiment Plan": s("data-scientist", ["PoC plan"], ["PoC-Experimentplan"]),

  // Product Manager
  "Personas": s("product", ["Personas"], ["Personas"]),
  "MVP Scope (MoSCoW)": s("product", ["MVP scope"], ["MVP-Scope (MoSCoW)"]),
  "User Journey": s("product", ["User journey"], ["User Journey"]),
  "A/B Test Plan": s("product", ["A/B test"], ["A/B-Testplan"]),
  "Jobs-to-be-Done": s("product", ["Jobs to be done"], ["Jobs-to-be-Done"]),
  "Feature Kill List": s("product", ["Kill list"], ["Feature-Kill-List"]),
  "Fake Door Test": s("product", ["Fake door"], ["Fake-Door-Test"]),
  "Retention Hook Map": s("product", ["Retention hooks"], ["Retention-Hook-Map"]),
  "Assumption Tests": s("product", ["Assumptions"], ["Annahmen-Tests"]),

  // Solution Architect
  "Architecture Overview": s("architect", ["Components"], ["Architektur-Überblick"]),
  "Tech Stack Decisions (ADR)": s("architect", ["Technology decisions"], ["Technologie-Entscheidungen (ADR)"]),
  "Non-Functional Requirements": s("architect", ["Quality requirements"], ["Nichtfunktionale Anforderungen"]),
  "Data & ML Pipeline": s("architect", ["Data & ML pipeline"], ["Daten- & ML-Pipeline"]),
  "Infrastructure Plan": s("architect", ["Infrastructure"], ["Infrastruktur-Plan"]),
  "Failure Mode Walkthrough": s("architect", ["Failure modes"], ["Failure-Mode-Walkthrough"]),
  "Vendor Lock-in Check": s("architect", ["Vendor lock-in"], ["Vendor-Lock-in-Check"]),
  "Load Story": s("architect", ["Load story"], ["Load Story"]),
  "Cost Model (TCO)": s("architect", ["Costs & timeline"], ["Kostenmodell (TCO)"]),

  // Enterprise Architect
  "IT Landscape": s("enterprise", ["IT landscape"], ["IT-Landschaft"]),
  "Integration Blueprint": s("enterprise", ["Integration blueprint"], ["Integrations-Blueprint"]),
  "Compliance Check": s("enterprise", ["Compliance"], ["Compliance-Check"]),
  "AI Model Register": s("enterprise", ["AI model register"], ["KI-Modellregister"]),
  "Shadow AI Scan": s("enterprise", ["Shadow AI scan"], ["Shadow-AI-Scan"]),
  "Data Lineage Map": s("enterprise", ["Data lineage"], ["Data-Lineage-Map"]),
  "Change Impact": s("enterprise", ["Change impact"], ["Change Impact"]),

  // Startup CTO
  "Lean Canvas": s("startup-cto", ["Lean canvas"], ["Lean Canvas"]),
  "MVP Core Loop": s("startup-cto", ["MVP core loop"], ["MVP-Kernschleife"]),
  "Lean Tech Stack": s("startup-cto", ["Lean tech stack"], ["Schlanker Tech-Stack"]),
  "Team Setup": s("startup-cto", ["Team setup"], ["Team-Setup"]),
  "Pivot Triggers": s("startup-cto", ["Pivot triggers"], ["Pivot-Auslöser"]),
  "Weekly Ship Log": s("startup-cto", ["Weekly ship log"], ["Wöchentliches Ship-Log"]),
  "Hiring Scorecard": s("startup-cto", ["Hiring scorecard"], ["Hiring-Scorecard"]),
  "Build-Measure-Learn Milestones": s("startup-cto", ["Build-measure-learn"], ["Build-Measure-Learn-Meilensteine"]),
  "Tech Debt Log": s("startup-cto", ["Tech debt log"], ["Tech-Debt-Log"]),

  // Change Manager
  "Skill-Gap Analysis": s("change", ["Skills"], ["Fähigkeitslücken"]),
  "ADKAR Assessment": s("change", ["Readiness (ADKAR)"], ["ADKAR-Einschätzung"]),
  "Role Matrix": s("change", ["Roles"], ["Rollen-Matrix"]),
  "Fear & Myth Board": s("change", ["Fears & myths"], ["Fear-&-Myth-Board"]),
  "Champion Network": s("change", ["Champions"], ["Champion-Netzwerk"]),
  "Win Wall": s("change", ["Win wall"], ["Win Wall"]),
  "Training & Communication Plan": s("change", ["Training & communication"], ["Schulungs- und Kommunikationsplan"]),
  "Adoption KPIs": s("change", ["Adoption KPIs"], ["Adoptions-KPIs"]),

  // General and Agentics Consultant
  "Idea Check": s("general", ["Your idea"], ["Deine Idee"]),
  "First Steps Plan": s("general", ["First steps"], ["Erste Schritte"]),
  "What the AI Needs": s("agentics", ["What it needs"], ["Was die KI braucht"]),
  "First Small Version": s("agentics", ["First version"], ["Die erste kleine Version"]),
};

/* ------------------------------ the registry ----------------------------- */

/** A = external research, B = reuses research, C = context and reasoning, D = internal data, E = later. */
export type MethodCategory = "A" | "B" | "C" | "D" | "E";
export type ExecutionType = "research" | "reasoning" | "internal-data" | "monitoring";

const CATEGORY: Record<MethodSource, MethodCategory> = { research: "A", reuse: "B", brief: "C", internal: "D", later: "E" };
const EXECUTION: Record<MethodCategory, ExecutionType> = { A: "research", B: "reasoning", C: "reasoning", D: "internal-data", E: "monitoring" };

/** What a method's section writes: the agxp blocks it draws and the columns of its tables. */
export interface MethodOutput {
  blocks: string[];
  columns: string[][];
}

/**
 * One consulting method, the shape of Ana's "Unified Method Registry" brief
 * adapted to the code that already exists:
 *
 *   - systemPrompt is `stations` (what the consultant asks) plus `sections`
 *     (what the document writes), the prompt text the method always had;
 *     methodPrompt() puts them into one string;
 *   - expertiseAreas are the consultant types that have it — profiles now,
 *     not containers, so one method sits in several without a second copy;
 *   - outputSchema is derived from the section text (`output`).
 */
export interface ConsultingMethod {
  /** Stable slug of the name. */
  id: string;
  /** The name in TYPE_CATALOG and in the `methods` table. */
  name: string;
  description: string;

  expertiseAreas: string[];
  applicableSituations: Situation[];
  /** The method sheet's "only if …", as the method's own text says it; null when it always applies. */
  trigger: string | null;
  projectStages: Stage[];
  supportedGoals: Goal[];

  category: MethodCategory;

  requiredInputs: InputId[];
  optionalInputs: InputId[];

  researchQuestions: ResearchQuestion[];
  /** Research agents it is written from: started for it. */
  researchDependencies: ResearchAgentId[];
  /** Research agents it uses only when another method started them. */
  optionalResearch: ResearchAgentId[];
  methodDependencies: string[];

  /** Every method is written with what is known and marks the rest "offen" (documentDraftPrompt). */
  supportsPartialResults: boolean;
  executionType: ExecutionType;

  /** The consultant type whose document the prompt text is taken from. */
  home: string;
  stations: Station[];
  sections: DocSection[];
  output: MethodOutput;

  /** In every project, whichever methods are chosen (Ana, 2026-12-10: the Lexicon, always). */
  alwaysIncluded: boolean;
  enabled: boolean;
  version: number;
}

/** The methods every project gets, whatever its prompt. */
export const ALWAYS_INCLUDED = ["Lexicon"];

export function methodId(name: string): string {
  return name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function triggerOf(stations: Station[], sections: DocSection[]): string | null {
  for (const text of [...stations.map(x => x.goal), ...sections.map(x => x.must)]) {
    const m = text.match(/(?:NUR|Nur) wenn (.+?)(?: — |: )/);
    if (m) return m[1].trim();
  }
  return null;
}

function outputOf(sections: DocSection[]): MethodOutput {
  const text = sections.map(x => x.must).join(" ");
  const blocks = [...new Set(text.match(/agxp-[a-z]+/g) ?? [])];
  const columns = [...text.matchAll(/Spaltenüberschriften in dieser Reihenfolge: ([^.]+?)\.(?:\s|$)/g)]
    .map(m => m[1].split("|").map(c => c.trim()).filter(Boolean));
  return { blocks, columns };
}

function build(name: string, src: Source): ConsultingMethod {
  const d = CONSULTANT_DELIVERABLES[src.home];
  const stations = src.stations.flatMap(l => d?.stations.filter(x => x.label === l) ?? []);
  const sections = src.sections.flatMap(t => d?.sections.filter(x => x.title === t) ?? []);
  const research = METHOD_RESEARCH[name] ?? { source: "brief", needs: [], uses: [] };
  const meta = METHOD_META[name];
  const category = CATEGORY[research.source];
  return {
    id: methodId(name),
    name,
    description: meta?.description ?? "",
    expertiseAreas: TYPE_CATALOG.consultant
      .filter(t => t.primary.includes(name) || t.secondary.includes(name)).map(t => t.id),
    applicableSituations: meta?.situations ?? [],
    trigger: triggerOf(stations, sections),
    projectStages: meta?.stages ?? [],
    supportedGoals: meta?.goals ?? [],
    category,
    requiredInputs: meta?.required ?? [],
    optionalInputs: meta?.optional ?? [],
    // Its own questions, then those of other methods it is written from (by id, asked once for both).
    researchQuestions: [
      ...(meta?.questions ?? []),
      ...(meta?.reuses ?? []).map(id => RESEARCH_QUESTIONS[id]).filter((x): x is ResearchQuestion => !!x),
    ],
    researchDependencies: research.needs,
    optionalResearch: research.uses,
    methodDependencies: meta?.dependsOn ?? [],
    supportsPartialResults: true,
    executionType: EXECUTION[category],
    home: src.home,
    stations,
    sections,
    output: outputOf(sections),
    alwaysIncluded: ALWAYS_INCLUDED.includes(name),
    enabled: true,
    version: 1,
  };
}

export const METHOD_REGISTRY: Record<string, ConsultingMethod> = Object.fromEntries(
  Object.entries(METHOD_SOURCES).map(([name, src]) => [name, build(name, src)]),
);

/** Every method's name, in registry order. */
export const ALL_METHODS: string[] = Object.keys(METHOD_REGISTRY);

/** One method by name or id, or null when the registry does not know it. */
export function methodEntry(nameOrId: string): ConsultingMethod | null {
  return METHOD_REGISTRY[nameOrId] ?? Object.values(METHOD_REGISTRY).find(m => m.id === nameOrId) ?? null;
}

/** The known, enabled methods of a list, in its order, each once. */
export function methodEntries(names: string[]): ConsultingMethod[] {
  const seen = new Set<string>();
  const out: ConsultingMethod[] = [];
  for (const n of names) {
    const m = methodEntry(n);
    if (m && m.enabled && !seen.has(m.name)) { seen.add(m.name); out.push(m); }
  }
  return out;
}

/**
 * The methods of a project: the chosen ones, in their order, then every
 * always-included method that is not among them. Nothing a choice leaves out
 * can drop the Lexicon.
 */
export function methodsForProject(chosen: string[]): ConsultingMethod[] {
  const picked = methodEntries(chosen);
  const always = methodEntries(ALWAYS_INCLUDED).filter(m => !picked.includes(m));
  return [...picked, ...always];
}

/** The methods of one category, in registry order. */
export function methodsInCategory(c: MethodCategory): ConsultingMethod[] {
  return Object.values(METHOD_REGISTRY).filter(m => m.category === c);
}

/**
 * The method's prompt as one German text, for when it runs on its own: what to
 * ask, and what to write. The same words the consultant's interview and the
 * document have always used.
 */
export function methodPrompt(m: ConsultingMethod): string {
  const ask = m.stations.map(s => `- ${s.goal}`).join("\n");
  const write = m.sections.map(s => `## ${s.title}\n${s.must}`).join("\n\n");
  return `Methode: ${m.name}\n\n` + (ask ? `So führst du sie durch:\n${ask}\n\n` : "") + `Im Dokument:\n${write}`;
}

/* -------------------------- expertise profiles --------------------------- */

/**
 * The eleven consultant types, kept for the projects and agents that already
 * name one, but now only a profile: a name and the methods it is good at,
 * pointing into the registry. A method in several profiles exists once.
 */
export interface ExpertiseProfile {
  id: string;
  name: string;
  methods: string[];
}

export const EXPERTISE_PROFILES: ExpertiseProfile[] = TYPE_CATALOG.consultant.map(t => ({
  id: t.id,
  name: t.type,
  methods: [...t.primary, ...t.secondary],
}));

/** The registry's methods of one profile; an unknown profile has none. */
export function methodsOfProfile(id: string): ConsultingMethod[] {
  return methodEntries(EXPERTISE_PROFILES.find(p => p.id === id)?.methods ?? []);
}
