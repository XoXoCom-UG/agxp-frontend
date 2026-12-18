/**
 * workflow-view.ts — what the workspace shows of a project's workflow, and how
 * it becomes the existing document panel's input (Ana, 2026-12-11, "Project
 * workspace and document generation"). Client-safe: no server imports.
 *
 * The status route (app/api/projects/workflow) answers with a WorkflowView,
 * read under the person's own token. The document is the methods' results in
 * plan order: a method's sections appear only once its result is persisted and
 * validated (status "completed" or "preliminary") — never while it is still
 * being written.
 */

import type { Deliverable, DocSection } from "./deliverable-parts.ts";
import type { DraftState, MethodDraft } from "./method-draft.ts";
import type { MethodStatus } from "./workflow-plan.ts";
import type { ResearchAgentId } from "./method-sources.ts";
import type { Questionnaire } from "./questionnaire.ts";

export type WorkflowStatus = "planning" | "running" | "completed" | "partial" | "failed";

export interface MethodView {
  methodId: string;
  name: string;
  priority: "essential" | "supporting";
  reason: string;
  supportedDecision: string;
  status: MethodStatus;
  sections: MethodDraft[];
  missing: string[];
  limitations: string[];
  error: string | null;
  /** The research it would need: why it is preliminary when it did not get it. */
  researchAgents: ResearchAgentId[];
  /** What the web research found for its questions, each with its pages (migration 0043). */
  sources: MethodSource[];
  /** True while research it waits for is queued or running. */
  researching: boolean;
  /** The section titles the method writes, for the document's order. */
  sectionTitles: string[];
  /** Bumped on every persisted result: a rerun shows the old one until this changes. */
  resultVersion: number;
}

/** One research finding a method was written from, as the document shows it under the method. */
export interface MethodSource {
  findingId: string;
  entity: string | null;
  claim: string;
  status: "supported_by_source" | "unverified" | "estimated" | "unknown";
  /** The person marked it as not relevant; the method was written again without it. */
  dismissed: boolean;
  retrievedAt: string;
  pages: { url: string; title: string; publisher: string; type: string }[];
}

export interface WorkflowView {
  projectId: string;
  status: WorkflowStatus;
  planVersion: number;
  error: string | null;
  consultingFocus: string[];
  /** Optional requests for more information, from the plan. */
  missingInformation: { field: string; question: string; affectedMethods: string[] }[];
  /** The follow-up questions (migration 0041); null for none, or before the migration. */
  questionnaire: Questionnaire | null;
  methods: MethodView[];
}

const HAS_RESULT: MethodStatus[] = ["completed", "preliminary"];

export const isFinished = (s: WorkflowStatus) => s === "completed" || s === "partial" || s === "failed";

/**
 * A method's sections are on screen: it has a persisted, validated result.
 * Sections are only ever written together with "completed" or "preliminary"
 * (lib/job-runner.ts), so a rerun that is generating or failed still shows the
 * last good one, never half of a new one.
 */
export const hasResult = (m: Pick<MethodView, "sections">) => m.sections.length > 0;

/** The document title shown for a workflow project: what the panel always says. */
const DOC_TITLE = "Consulting Methods";

/**
 * The panel's deliverable for a workflow project: every planned method's
 * sections, in plan order. A preliminary method's sections say so in their
 * heading line (the panel shows `missing` under each).
 */
export function workflowDeliverable(view: WorkflowView): Deliverable {
  const sections: DocSection[] = view.methods.flatMap(m => m.sectionTitles.map(title => ({ title, must: "" })));
  return { title: DOC_TITLE, subtitle: "", stations: [], sections, generatePrompt: "", regeneratePrompt: "" };
}

/**
 * The panel's draft: the sections of every method that has a result. A
 * preliminary method's sections carry its limitation as what is missing,
 * so the panel never shows them as finished.
 */
export function workflowDraft(view: WorkflowView, preliminaryLabel: string): DraftState {
  const drafts: MethodDraft[] = [];
  for (const m of view.methods) {
    if (!hasResult(m)) continue;
    for (const s of m.sections) {
      const missing = m.status === "preliminary"
        ? [preliminaryLabel, s.missing].filter(Boolean).join(" · ")
        : s.missing;
      drafts.push({ ...s, missing: missing || undefined });
    }
  }
  const working = view.methods.some(m => !HAS_RESULT.includes(m.status) && m.status !== "failed");
  const allFailed = view.methods.length > 0 && view.methods.every(m => m.status === "failed");
  return {
    kind: "workflow",
    status: drafts.length ? "ready" : allFailed || view.status === "failed" ? "failed" : "pending",
    drafts,
    updating: drafts.length > 0 && working,
  };
}

/** The one line under the panel's title: what is done, honestly. */
export function progressCounts(view: WorkflowView): { done: number; preliminary: number; failed: number; total: number } {
  return {
    done: view.methods.filter(m => m.status === "completed").length,
    preliminary: view.methods.filter(m => m.status === "preliminary").length,
    failed: view.methods.filter(m => m.status === "failed").length,
    total: view.methods.length,
  };
}
