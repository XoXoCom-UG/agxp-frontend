/**
 * method-sources.ts — what each method is written from (Ana, 2026-12-10), as
 * data: which research domain it would need (competitors, market, tools &
 * prices, regulation), or that it is written from the person's text, their own
 * data, or only later. The registry's categories A-E come from here.
 *
 * Web research runs for the pilot methods only (2026-12-17, RESEARCH_METHODS in
 * lib/research-plan.ts; their questions are in lib/method-metadata.ts). Any other
 * method that would need research is written without it and saved as
 * "preliminary" ("Written without research"), never with facts about third
 * parties from the model's memory. lib/method-sources.test.ts holds this file
 * against the catalog.
 */

import { TYPE_CATALOG } from "./agent-types.ts";

export type ResearchAgentId = "competitors" | "market" | "tools" | "regulation";

export const RESEARCH_AGENT_IDS: ResearchAgentId[] = ["competitors", "market", "tools", "regulation"];

/** The research domains by name, for the screen (English; German in lib/i18n.ts) and the prompts. */
export const RESEARCH_LABELS: Record<ResearchAgentId, string> = {
  competitors: "Competitors",
  market: "Market",
  tools: "Tools & prices",
  regulation: "Regulation",
};

/**
 * How a method is written:
 * - research: it needs facts from the web (its domain, `needs`);
 * - reuse: it is written from what the research found (and needs those domains);
 * - brief: from the person's text and reasoning alone, in one call;
 * - internal: from the person's own data, which no web search has — a typical
 *   version marked as an assumption, and one precise question;
 * - later: a tool for a project already running, not part of the first analysis.
 */
export type MethodSource = "research" | "reuse" | "brief" | "internal" | "later";

export interface MethodResearch {
  source: MethodSource;
  /** Research this method needs: without it, its result is preliminary. */
  needs: ResearchAgentId[];
  /** Research it reads when another method needed it anyway. */
  uses: ResearchAgentId[];
}

const m = (source: MethodSource, needs: ResearchAgentId[] = [], uses: ResearchAgentId[] = []): MethodResearch =>
  ({ source, needs, uses });

/** Every method of TYPE_CATALOG, by its catalog label. */
export const METHOD_RESEARCH: Record<string, MethodResearch> = {
  // research: an agent searches for it
  "Competitor Benchmark": m("research", ["competitors"]),
  "Market / Opportunity Gaps": m("research", ["market"]),
  "Scenario Planning": m("research", ["market"]),
  "Build / Buy / Partner Matrix": m("research", ["tools"], ["competitors"]),
  "Cost Model (TCO)": m("research", ["tools"]),
  "Lean Tech Stack": m("research", ["tools"]),
  "Tech Stack Decisions (ADR)": m("research", ["tools"]),
  "Model Options": m("research", ["tools"]),
  "Vendor Lock-in Check": m("research", ["tools"]),
  "Compliance Check": m("research", ["regulation"]),

  // reuse: written from what the agents found
  "SWOT": m("reuse", ["competitors", "market"]),
  "Idea Check": m("reuse", ["competitors", "market"]),
  "Lean Canvas": m("reuse", ["market", "competitors"]),
  "Personas": m("reuse", ["market"], ["competitors"]),
  "Jobs-to-be-Done": m("reuse", ["competitors"]),
  "Use-Case Prioritization": m("reuse", ["market"]),
  "AI Use-Case Canvas": m("reuse", [], ["market", "tools"]),
  "Risk Register": m("reuse", [], ["regulation", "competitors", "market"]),
  "Governance Model": m("reuse", [], ["regulation"]),
  "Infrastructure Plan": m("reuse", [], ["tools"]),
  "Data & ML Pipeline": m("reuse", [], ["tools"]),
  "Fear & Myth Board": m("reuse", [], ["market"]),

  // brief: the person's text and reasoning, one call
  "Gap Analysis + Action Plan": m("brief", [], ["market"]),
  "Future Headline": m("brief"),
  "Consultant-Coach Debate": m("brief", [], ["competitors", "market", "tools"]),
  "SMART Goals": m("brief"),
  "People & Change": m("brief"),
  "Requirements (User Stories + MoSCoW)": m("brief"),
  "Impact Mapping": m("brief"),
  "Edge Case Hunt": m("brief"),
  "Definition of Done": m("brief"),
  "Roadmap": m("brief"),
  "Stakeholder Map": m("brief"),
  "Pre-Mortem": m("brief", [], ["competitors", "regulation"]),
  "OKRs": m("brief"),
  "Problem Framing": m("brief"),
  "Human-in-the-Loop Design": m("brief", [], ["regulation"]),
  "Evaluation Metrics": m("brief"),
  "PoC Experiment Plan": m("brief"),
  "MVP Scope (MoSCoW)": m("brief", [], ["competitors"]),
  "User Journey": m("brief"),
  "A/B Test Plan": m("brief"),
  "Feature Kill List": m("brief"),
  "Fake Door Test": m("brief"),
  "Retention Hook Map": m("brief"),
  "Assumption Tests": m("brief", [], ["market"]),
  "Architecture Overview": m("brief", [], ["tools"]),
  "Non-Functional Requirements": m("brief"),
  "Failure Mode Walkthrough": m("brief"),
  "Load Story": m("brief"),
  "Change Impact": m("brief"),
  "MVP Core Loop": m("brief"),
  "Pivot Triggers": m("brief", [], ["market"]),
  "Build-Measure-Learn Milestones": m("brief"),
  "Role Matrix": m("brief"),
  "Champion Network": m("brief"),
  "Training & Communication Plan": m("brief"),
  "Adoption KPIs": m("brief"),
  "First Steps Plan": m("brief", [], ["competitors", "market"]),
  "First Small Version": m("brief", [], ["tools"]),
  "Lexicon": m("brief"),
  // The opening questions on what the person already knows (Ana, 2026-12-10: C, not "later").
  "Knowledge Check": m("brief"),
  "At a Glance": m("brief", [], ["competitors", "market", "tools", "regulation"]),

  // internal: the person's own data
  "As-Is / To-Be": m("internal"),
  "Process Mapping": m("internal"),
  "Pain Point Heatmap": m("internal"),
  "Data Mapping": m("internal"),
  "Data Readiness": m("internal"),
  "Label Audit": m("internal"),
  "IT Landscape": m("internal"),
  "Integration Blueprint": m("internal", [], ["tools"]),
  "AI Model Register": m("internal"),
  "Shadow AI Scan": m("internal"),
  "Data Lineage Map": m("internal", [], ["regulation"]),
  "Skill-Gap Analysis": m("internal"),
  "ADKAR Assessment": m("internal"),
  "Team Setup": m("internal"),
  "Hiring Scorecard": m("internal"),
  "What the AI Needs": m("internal", [], ["regulation"]),
  "Root Cause Analysis (5 Whys)": m("internal"),
  "Capability Maturity": m("internal", [], ["market"]),

  // later: for a project that is already running
  "Transformation Pulse Check": m("later"),
  "Weekly Ship Log": m("later"),
  "Win Wall": m("later"),
  "Model Card": m("later"),
  "Tech Debt Log": m("later"),
};

/** The methods of a consultant type, primary first; none for an unknown id. */
export function methodsOfKind(kind: string): string[] {
  const t = TYPE_CATALOG.consultant.find(x => x.id === kind);
  return t ? [...t.primary, ...t.secondary] : [];
}

/** The agents a set of methods needs, in the fixed order of RESEARCH_AGENT_IDS. */
export function researchAgentsFor(methods: string[]): ResearchAgentId[] {
  const wanted = new Set(methods.flatMap(x => METHOD_RESEARCH[x]?.needs ?? []));
  return RESEARCH_AGENT_IDS.filter(id => wanted.has(id));
}

export function isResearchAgentId(v: unknown): v is ResearchAgentId {
  return typeof v === "string" && (RESEARCH_AGENT_IDS as string[]).includes(v);
}
