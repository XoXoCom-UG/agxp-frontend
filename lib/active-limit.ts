/**
 * One project = one consultant (meeting 2026-12-04, Ana; Patryk: "Projekt und
 * Agent legen wir zusammen"): archiving a project archives its consultant and
 * the other way round, so Project History and the Agent Dashboard never
 * disagree about what is put away.
 *
 * Archiving frees nothing: the plan's limit is new projects a month (Ana,
 * 2026-12-10; lib/plans.ts), counted by when a project began. This file is
 * only the pure rule for which consultant goes with which project.
 */

import type { Project } from "./projects.ts";

type ProjectLike = Pick<Project, "id" | "consultant_agent_id" | "status">;

/**
 * Archiving a project from Project History: its consultant goes with it —
 * unless the consultant still has another open project (an account from
 * before 2026-12-04, when one consultant served many).
 */
export function consultantToArchiveWith(project: ProjectLike, projects: ProjectLike[]): string | null {
  const id = project.consultant_agent_id;
  if (!id) return null;
  const others = projects.some(p => p.id !== project.id && p.consultant_agent_id === id && p.status !== "Archived");
  return others ? null : id;
}
