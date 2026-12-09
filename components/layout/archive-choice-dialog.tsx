"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Agent } from "@/lib/agents";
import { listProjects, PLACEHOLDER_PROJECT_NAME, type Project } from "@/lib/projects";
import { archiveCandidates } from "@/lib/active-limit";
import { agoStr } from "@/lib/utils";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { useExit } from "@/lib/use-exit";
import { useT } from "@/lib/language";
import { useEntitlement } from "@/lib/entitlement";
import { PLANS, upgradeTarget } from "@/lib/plans";
import { UpgradeButton } from "@/components/layout/upgrade-button";

/**
 * The window Start opens at the plan's limit (meeting 2026-12-04, Patryk: "es
 * klappt ein Fenster auf, entscheidet, welches der vier archiviert"). Every
 * project has its own consultant, so the person picks projects; the one used
 * longest ago is already ticked, so the quickest way through is one click.
 * Nothing is archived until they confirm, and Cancel leaves everything as it was.
 */
export function ArchiveChoiceDialog({ agents, need, max, planLabel, restoring, onConfirm, onCancel }: {
  agents: Agent[];
  /** How many must go (lib/active-limit.ts placesToFree). */
  need: number;
  /** The plan's number of active projects. */
  max: number;
  planLabel: string;
  /** Opened by Restore in the Agent Dashboard, with the name of what comes back, instead of by Start. */
  restoring?: string;
  /** The consultants chosen; their projects go with them. */
  onConfirm: (consultantIds: string[]) => void;
  onCancel: () => void;
}) {
  const tr = useT();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const candidates = archiveCandidates(agents, projects ?? []);
  const [chosen, setChosen] = useState<string[] | null>(null);
  // Ticked once the projects are known, so "used longest ago" is real.
  const picked = chosen ?? (projects ? candidates.slice(0, need).map(c => c.agent.id) : []);

  useEffect(() => {
    let alive = true;
    // Without the list the consultants still show, by name.
    listProjects().then(p => { if (alive) setProjects(p); }, () => { if (alive) setProjects([]); });
    return () => { alive = false; };
  }, []);

  useDialogFocus(ref);
  const [closing, exitThen] = useExit();
  const cancel = () => exitThen(onCancel);
  const cancelRef = useRef(cancel);
  useEffect(() => { cancelRef.current = cancel; });
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") cancelRef.current(); }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // The other way out of the window: a plan with more room, so nothing has
  // to go. Not drawn on Max, which has nothing above it.
  const { plan } = useEntitlement();
  const next = upgradeTarget(plan.id);

  const single = need === 1;
  function toggle(id: string) {
    setChosen(single ? [id] : picked.includes(id) ? picked.filter(x => x !== id) : [...picked, id]);
  }

  const title = restoring
    ? (single ? tr("Archive a project to restore {name}", { name: restoring }) : tr("Archive {n} projects to restore {name}", { n: String(need), name: restoring }))
    : (single ? tr("Archive a project to start a new one") : tr("Archive {n} projects to start a new one", { n: String(need) }));
  const body = max === 1
    ? tr("The {plan} plan has room for one active project. It goes to the archive with its consultant, and you can restore it any time in the Agent Dashboard.", { plan: planLabel })
    : tr("The {plan} plan has room for {max} active projects, each with its own consultant. Choose what goes to the archive. You can restore it any time in the Agent Dashboard.", { plan: planLabel, max: String(max) });

  return createPortal(
    <div className={`modal-overlay${closing ? " is-closing" : ""}`}
      onClick={e => { if (e.target === e.currentTarget) cancel(); }}>
      <div ref={ref} className="modal arch-modal" role="dialog" aria-modal="true"
        aria-labelledby={titleId} aria-describedby={bodyId}>
        <h2 id={titleId}>{title}</h2>
        <div className="sub" id={bodyId}>{body}</div>

        {!projects ? (
          <div className="arch-loading" role="status"><span className="spinner" aria-hidden="true" />{tr("Loading your projects…")}</div>
        ) : (
          <ul className="arch-list" role={single ? "radiogroup" : "group"} aria-labelledby={titleId}>
            {candidates.map(({ agent, projects: open, lastUsed }) => {
              const on = picked.includes(agent.id);
              const first = open[0];
              const name = !first ? tr("No project yet")
                : first.name === PLACEHOLDER_PROJECT_NAME ? tr("New project") : first.name;
              return (
                <li key={agent.id}>
                  <label className="arch-row" data-on={on || undefined}>
                    <input type={single ? "radio" : "checkbox"} name="arch-choice" checked={on}
                      onChange={() => toggle(agent.id)} />
                    <span className="arch-text">
                      <b>{name}</b>
                      <small>
                        {agent.name}
                        {lastUsed && <> · {tr(agoStr(lastUsed))}</>}
                        {open.length > 1 && <> · {tr("+{n} more projects", { n: String(open.length - 1) })}</>}
                      </small>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        {next && (
          <div className="arch-upgrade">
            <span>{tr("Or keep them all: {plan} has room for {n} active projects.", { plan: PLANS[next].label, n: String(PLANS[next].maxAgents) })}</span>
            <UpgradeButton />
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={cancel}>{tr("Cancel")}</button>
          <button type="button" className="btn btn-plum" disabled={picked.length < need}
            onClick={() => onConfirm(picked)}>
            {restoring
              ? (single ? tr("Archive and restore") : tr("Archive {n} and restore", { n: String(picked.length) }))
              : (single ? tr("Archive and start") : tr("Archive {n} and start", { n: String(picked.length) }))}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
