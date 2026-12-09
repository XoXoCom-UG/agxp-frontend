/**
 * One project = one consultant (meeting 2026-12-04, Ana; Patryk: "Projekt und
 * Agent legen wir zusammen"). Every new project gets a consultant of its own,
 * so the plan's number of consultants (`maxAgents`) is the number of projects
 * that can be active at once. At the limit Start opens a window that asks which
 * project to archive ("es klappt ein Fenster auf, entscheidet, welches der
 * vier archiviert"); archiving a project archives its consultant and the other
 * way round, so the two never disagree.
 *
 * The pure half: which consultants hold a place, how many must go, and which
 * projects go with them. The database trigger from 0035 is what enforces the
 * limit; this is only so the person is asked before it says no.
 */

import type { Agent } from "./agents.ts";
import type { Project } from "./projects.ts";

type AgentLike = Pick<Agent, "id" | "type" | "archived_at">;
type ProjectLike = Pick<Project, "id" | "consultant_agent_id" | "status" | "last_activity_at">;

/** The consultants that hold one of the plan's places. The Assistant holds none. */
export function activeConsultants<A extends AgentLike>(agents: A[]): A[] {
  return agents.filter(a => a.type === "consultant" && !a.archived_at);
}

/** How many must be archived before one more can start: 0 below the limit,
 *  more than 1 only when the plan got smaller than the team. */
export function placesToFree(agents: AgentLike[], maxAgents: number): number {
  return Math.max(0, activeConsultants(agents).length - Math.max(1, maxAgents) + 1);
}

/** This consultant's projects that are not archived yet, the most recent first. */
export function openProjectsOf<P extends ProjectLike>(agentId: string, projects: P[]): P[] {
  return projects
    .filter(p => p.consultant_agent_id === agentId && p.status !== "Archived")
    .sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at));
}

/**
 * The active consultants in the order the window lists them: the one used
 * longest ago first, since that is the one a person most likely means to put
 * away. A consultant with no project (a start that failed half way) is first
 * of all — it holds a place for nothing.
 */
export function archiveCandidates<A extends AgentLike & Pick<Agent, "created_at">, P extends ProjectLike>(
  agents: A[], projects: P[],
): { agent: A; projects: P[]; lastUsed: string }[] {
  return activeConsultants(agents)
    .map(agent => {
      const open = openProjectsOf(agent.id, projects);
      return { agent, projects: open, lastUsed: open[0]?.last_activity_at ?? "" };
    })
    .sort((a, b) => a.lastUsed.localeCompare(b.lastUsed) || a.agent.created_at.localeCompare(b.agent.created_at));
}

/**
 * Archiving a project from Project History: its consultant goes with it, and
 * so frees its place — unless the consultant still has another open project
 * (an account from before 2026-12-04, when one consultant served many).
 */
export function consultantToArchiveWith(project: ProjectLike, projects: ProjectLike[]): string | null {
  const id = project.consultant_agent_id;
  if (!id) return null;
  const others = projects.some(p => p.id !== project.id && p.consultant_agent_id === id && p.status !== "Archived");
  return others ? null : id;
}
