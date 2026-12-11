import { createClient } from "@/lib/supabase";
import { setAgentArchived } from "@/lib/agents";
import { archiveProject, type Project } from "@/lib/projects";
import { consultantToArchiveWith } from "@/lib/active-limit";

/**
 * Archive and restore for one project = one consultant (meeting 2026-12-04):
 * the project and its consultant go to the archive together and come back
 * together, so Project History and the Agent Dashboard never disagree about
 * what is active. The rule for which goes with which is in lib/active-limit.ts.
 *
 * The consultant is what holds the plan's place, so it goes first; the
 * projects' status follows and a failure there is not thrown — the place is
 * already free, and a project left in the active list is cosmetic.
 */

/** Archives these consultants and every open project they hold. */
export async function archiveConsultants(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await Promise.all(ids.map(id => setAgentArchived(id, true)));
  await createClient().from("agxp_projects").update({ status: "Archived" })
    .in("consultant_agent_id", ids).neq("status", "Archived")
    .then(() => {}, () => {});
}

/** Brings a consultant back and its archived projects with it. Throws the
 *  database's own words when the plan has no place left (trigger, 0035). */
export async function restoreConsultant(id: string): Promise<string | null> {
  const at = await setAgentArchived(id, false);
  await createClient().from("agxp_projects").update({ status: "In Progress" })
    .eq("consultant_agent_id", id).eq("status", "Archived")
    .then(() => {}, () => {});
  return at;
}

/** Archives a project from Project History, and its consultant with it
 *  unless that consultant still has another open project. */
export async function archiveProjectTogether(project: Project, projects: Project[]): Promise<string | null> {
  await archiveProject(project.id);
  const consultant = consultantToArchiveWith(project, projects);
  if (consultant) await setAgentArchived(consultant, true).catch(() => {});
  return consultant;
}
