"use client";

import { useState } from "react";
import { useT } from "@/lib/language";
import { progressCounts, type WorkflowView } from "@/lib/workflow-view";
import type { MethodStatus } from "@/lib/workflow-plan";

/**
 * What the project's workflow is doing, above the document (Ana, 2026-12-11:
 * "Project workspace and document generation"): the methods the plan chose,
 * each with its own status, preliminary ones marked, a failed one with its
 * reason and Try again; and the plan's optional questions.
 * Updated live from Supabase Realtime through useWorkflow().
 *
 * It only says what the database says — a method is "Ready" once its result
 * was saved and checked, never while it is still being written.
 */
export function WorkflowStatus({ workflow, onRerun }: {
  workflow: WorkflowView;
  onRerun?: (methodId: string) => Promise<void>;
}) {
  const tr = useT();
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const label: Record<MethodStatus, string> = {
    queued: tr("Queued"),
    waiting_for_dependencies: tr("Waiting"),
    researching: tr("Researching"),
    generating: tr("Writing"),
    preliminary: tr("Preliminary"),
    completed: tr("Ready"),
    failed: tr("Failed"),
  };

  async function rerun(methodId: string) {
    if (!onRerun) return;
    setBusy(b => ({ ...b, [methodId]: true }));
    setFailed(f => ({ ...f, [methodId]: "" }));
    try { await onRerun(methodId); }
    catch (e) { setFailed(f => ({ ...f, [methodId]: e instanceof Error ? tr(e.message) : tr("Try again later.") })); }
    finally { setBusy(b => ({ ...b, [methodId]: false })); }
  }

  if (workflow.status === "planning") {
    return (
      <div className="wf" role="status" aria-live="polite">
        <p className="wf-lead"><span className="spinner" aria-hidden="true" />{tr("Choosing the methods for your project…")}</p>
        <p className="wf-note">{tr("You can already write to your consultant. Nothing here waits for your answers.")}</p>
      </div>
    );
  }
  if (workflow.status === "failed" && workflow.methods.length === 0) {
    return (
      <div className="wf" role="alert">
        <p className="wf-lead">{tr("The plan for your project could not be made.")}</p>
        {workflow.error && <p className="wf-note">{tr(workflow.error)}</p>}
      </div>
    );
  }

  const c = progressCounts(workflow);
  return (
    <div className="wf" aria-live="polite">
      <p className="wf-lead">
        {tr("{done} of {total} methods ready", { done: String(c.done), total: String(c.total) })}
        {c.preliminary > 0 && ` · ${tr("{n} preliminary", { n: String(c.preliminary) })}`}
        {c.failed > 0 && ` · ${tr("{n} failed", { n: String(c.failed) })}`}
      </p>
      <ul className="wf-list">
        {workflow.methods.map(m => (
          <li key={m.methodId} className={`wf-m is-${m.status}`}>
            <span className="wf-m-row">
              <b className="wf-m-name" title={m.reason || undefined}>{m.name}</b>
              {m.priority === "essential" && <span className="wf-tag">{tr("Essential")}</span>}
              <span className={`wf-chip is-${m.status}`}>
                {(m.status === "generating" || m.status === "researching") && <span className="spinner" aria-hidden="true" />}
                {label[m.status]}
              </span>
            </span>
            {m.status === "preliminary" && m.limitations.length > 0 && (
              <span className="wf-m-note">{m.limitations.join(" · ")}</span>
            )}
            {m.error && (m.status === "failed" || m.status === "queued") && <span className="wf-m-err">{tr(m.error)}</span>}
            {failed[m.methodId] && <span className="wf-m-err" role="alert">{failed[m.methodId]}</span>}
            {onRerun && (m.status === "failed" || m.status === "preliminary") && (
              <button type="button" className="gd-mini is-refine" disabled={busy[m.methodId]} onClick={() => rerun(m.methodId)}>
                {m.status === "failed" ? tr("Try again") : tr("Write again")}
              </button>
            )}
          </li>
        ))}
      </ul>
      {workflow.missingInformation.length > 0 && (
        <div className="wf-ask">
          <p className="wf-ask-t">{tr("Your consultant would like to know (optional):")}</p>
          <ul>{workflow.missingInformation.slice(0, 5).map(q => <li key={q.question}>{q.question}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
