"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { listAgents, type Agent } from "@/lib/agents";
import { archiveConsultants, restoreConsultant } from "@/lib/project-archive";
import { placesToFree } from "@/lib/active-limit";
import { ArchiveChoiceDialog } from "@/components/layout/archive-choice-dialog";
import { useT } from "@/lib/language";
import { useEntitlement } from "@/lib/entitlement";
import { loadTeamStats, compactNumber, EMPTY_STATS, type TeamStats } from "@/lib/team-stats";
import { applyWork } from "@/lib/mascot-level";
import { describeDbError } from "@/lib/db-error";
import { EmptyState } from "@/components/layout/empty-state";
import { Stat, Bars, Meter, AgentBoard } from "@/components/layout/agent-dashboard";
import {
  IconPlus, IconAlert, IconRefresh,
} from "@/components/layout/agxp-icons";

/**
 * The Agent Dashboard: the team, its numbers and its documents. It opens in a
 * panel that slides in from the right over the workspace (Ana, 2026-12-04:
 * "not a new page"), and still as a page at /dashboard/agents for an old link.
 * `onLeave` runs when "New task" takes you away, so the panel closes on the way.
 */
export function AgentDashboard({ onLeave }: { onLeave?: () => void }) {
  const tr = useT();
  const { token } = useAuth();
  const router = useRouter();
  const { plan } = useEntitlement();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [stats, setStats] = useState<TeamStats>(EMPTY_STATS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  /** Restore at the plan's limit: the agent waiting for a place. */
  const [waiting, setWaiting] = useState<{ agent: Agent; need: number } | null>(null);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    // The numbers are a garnish: if they fail, the team still shows.
    Promise.all([listAgents(), loadTeamStats().catch(() => EMPTY_STATS)])
      .then(([a, s]) => {
        if (!alive) return;
        setAgents(a); setStats(s); setLoadError(false);
        // The level is stored on the agent and raised after each answer; the
        // stats count the work again from the messages, which also catches a
        // document the database function does not (one the model forgot to
        // mark). applyWork only ever raises, so it cannot undo a stored level.
        for (const [id, u] of Object.entries(s.byAgent)) applyWork(id, { replies: u.replies, docProjects: u.docs });
      })
      .catch(() => { if (alive) setLoadError(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [token, attempt]);

  function retry() { setLoading(true); setLoadError(false); setAttempt(n => n + 1); }
  function newTask() { onLeave?.(); router.push("/dashboard"); }

  // The plan's places for consultants — one per active project (meeting
  // 2026-12-04): how much of the team is hired. The Assistant is not counted,
  // and archived agents hold no place.
  const slots = plan.maxAgents;
  const filled = Math.min(slots, agents.filter(a => !a.archived_at && a.type === "consultant").length);

  // Archive or restore, the consultant and its projects together. Undoable
  // both ways, so no "are you sure?" — except a restore at the plan's limit,
  // which first asks which project makes room, like Start does.
  async function setArchived(target: Agent, archived: boolean) {
    setActionError(null);
    if (!archived && target.type === "consultant") {
      const need = placesToFree(agents, plan.maxAgents);
      if (need > 0) { setWaiting({ agent: target, need }); return; }
    }
    try {
      if (archived) await archiveConsultants([target.id]);
      const at = archived ? new Date().toISOString() : await restoreConsultant(target.id);
      setAgents(list => list.map(a => a.id === target.id ? { ...a, archived_at: at } : a));
    } catch (e) {
      setActionError(describeDbError(e, `${archived ? "Archiving" : "Restoring"} ${target.name}`));
    }
  }

  /** The window's answer: the chosen ones go, then the waiting one comes back. */
  async function makeRoomAndRestore(ids: string[]) {
    const target = waiting?.agent;
    setWaiting(null);
    if (!target) return;
    setActionError(null);
    try {
      await archiveConsultants(ids);
      const now = new Date().toISOString();
      setAgents(list => list.map(a => ids.includes(a.id) ? { ...a, archived_at: now } : a));
      const at = await restoreConsultant(target.id);
      setAgents(list => list.map(a => a.id === target.id ? { ...a, archived_at: at } : a));
    } catch (e) {
      setActionError(describeDbError(e, `Restoring ${target.name}`));
    }
  }

  return (
    <div className="agx-board">
      {waiting && (
        <ArchiveChoiceDialog agents={agents.filter(a => a.id !== waiting.agent.id)} need={waiting.need}
          max={plan.maxAgents} planLabel={plan.label} restoring={waiting.agent.name}
          onConfirm={ids => void makeRoomAndRestore(ids)} onCancel={() => setWaiting(null)} />
      )}
      {actionError && (
        <div className="load-error" role="alert">
          <IconAlert size={14} />
          <span className="le-text">{tr(actionError)}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActionError(null)}>{tr("Dismiss")}</button>
        </div>
      )}
      {loadError && (
        <div className="load-error" role="alert">
          <IconAlert size={14} />
          <span className="le-text">{tr("Your agents couldn't be loaded. Check your connection and try again.")}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={retry}><IconRefresh size={12} />{tr("Retry")}</button>
        </div>
      )}
      {loading && <div className="ag-loading" role="status"><span className="spinner" aria-hidden="true" />{tr("Loading your team…")}</div>}

      {!loading && !loadError && agents.length === 0 && (
        <EmptyState title={tr("No agents yet")}
          body={tr("Agents appear here once you create one. Start a task and pick “Create new agent”, and this is where you will watch them grow.")}
          action={<button className="btn btn-hero" onClick={newTask}><IconPlus />{tr("New task")}</button>} />
      )}

      {!loading && !loadError && agents.length > 0 && (
        // An agent opens in a card over its own role, not on a page of
        // its own (Ana, 2026-10-01): the team stays in view behind it.
        <AgentBoard agents={agents} usage={stats.byAgent} plan={plan}
          // The numbers stand in the column on the left, over the filters,
          // like the overview in Project History (Ana, 2026-12-04).
          overview={
            <ul className="agx-stats is-side" aria-label={tr("Your team at a glance")}>
              <Stat label={tr("Projects in progress")} value={String(stats.projectsInProgress)} />
              <Stat label={tr("Tokens used, est.")} value={compactNumber(stats.tokens)}
                hint={tr("Estimated from the length of your conversations. The bars are the last 8 days.")}>
                <Bars values={stats.tokensByDay} />
              </Stat>
              <Stat label={tr("Consultants")} value={`${filled}/${slots}`}>
                <Meter value={filled} max={slots} />
              </Stat>
            </ul>
          }
          onArchive={a => setArchived(a, true)} onRestore={a => setArchived(a, false)}
          onAdd={newTask} />
      )}
    </div>
  );
}
