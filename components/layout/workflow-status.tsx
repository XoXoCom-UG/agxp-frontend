"use client";

import { useState } from "react";
import { useT } from "@/lib/language";
import { md } from "@/lib/markdown";
import { hasResult, type MethodView, type WorkflowView } from "@/lib/workflow-view";
import type { MethodStatus } from "@/lib/workflow-plan";
import { IconRefresh, IconSpark } from "@/components/layout/agxp-icons";

/**
 * A workflow project's document (Ana, 2026-12-11: "I want it to be directly
 * the document, and next to the document those buttons, so super discreet"):
 * no list of statuses above it — the methods' results ARE the page, each with
 * two quiet buttons beside it (Refine, Write again) and, when it is
 * preliminary, one small dot whose tooltip says why. A method not written yet
 * is its name and a line of skeleton; a failed one, its name and Try again.
 * Updated live from Supabase Realtime through useWorkflow().
 *
 * It only shows what the database says — a result appears once it was saved
 * and checked, never while it is still being written.
 */

const RUNNING: MethodStatus[] = ["queued", "waiting_for_dependencies", "researching", "generating"];

/** The research domains, in the words the dot's tooltip uses (lib/method-sources.ts RESEARCH_LABELS). */
const RESEARCH_WORDS: Record<string, string> = {
  competitors: "Competitors",
  market: "Market",
  tools: "Tools & prices",
  regulation: "Regulation",
};

export function WorkflowDocument({ workflow, onRerun, onRefine, refineBusy }: {
  workflow: WorkflowView;
  onRerun?: (methodId: string) => Promise<void>;
  /** Sends the method to the consultant: it explains it and asks what makes it exact. */
  onRefine?: (label: string, draft: { text: string; missing?: string }) => void;
  refineBusy?: boolean;
}) {
  const tr = useT();

  if (workflow.status === "planning") {
    return (
      <div className="wfd-plan" role="status" aria-live="polite">
        <p className="wfd-quiet"><span className="spinner" aria-hidden="true" />{tr("Choosing the methods for your project…")}</p>
        <div className="gd-wait" aria-hidden="true">{[0, 1, 2].map(i => <span key={i}><i /><i /><i /></span>)}</div>
      </div>
    );
  }
  if (workflow.status === "failed" && workflow.methods.length === 0) {
    return (
      <p className="wfd-quiet" role="alert">
        {tr("The plan for your project could not be made.")}
        {workflow.error ? ` ${tr(workflow.error)}` : ""}
      </p>
    );
  }
  return (
    <>
      {workflow.methods.map(m => (
        <WorkflowMethod key={m.methodId} m={m} onRerun={onRerun} onRefine={onRefine} refineBusy={refineBusy} />
      ))}
    </>
  );
}

function WorkflowMethod({ m, onRerun, onRefine, refineBusy }: {
  m: MethodView;
  onRerun?: (methodId: string) => Promise<void>;
  onRefine?: (label: string, draft: { text: string; missing?: string }) => void;
  refineBusy?: boolean;
}) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = RUNNING.includes(m.status);

  async function rerun() {
    if (!onRerun) return;
    setBusy(true);
    setError("");
    try { await onRerun(m.methodId); }
    catch (e) { setError(e instanceof Error ? tr(e.message) : tr("Try again later.")); }
    finally { setBusy(false); }
  }

  if (!hasResult(m)) {
    const failed = m.status === "failed";
    return (
      <section className="wfd-m is-empty" aria-busy={!failed || undefined}>
        <div className="wfd-head">
          <span className="wfd-name">{m.name}</span>
          <span className="wfd-state">
            {failed ? tr("Could not be written") : (
              <><span className="spinner" aria-hidden="true" />{m.status === "generating" ? tr("Writing…") : tr("Coming up")}</>
            )}
          </span>
          {failed && onRerun && (
            <button type="button" className="wfd-text-btn" disabled={busy} onClick={rerun}>{tr("Try again")}</button>
          )}
        </div>
        {!failed && <div className="gd-wait" aria-hidden="true"><span><i /><i /><i /></span></div>}
        {(error || (failed && m.error)) && <p className="wfd-err" role="alert">{error || tr(m.error!)}</p>}
      </section>
    );
  }

  const heading = m.sections[0]?.heading || m.sections[0]?.label || m.name;
  const text = m.sections.map(s => `## ${s.heading || s.label}\n\n${s.text}`).join("\n\n");
  const open = m.missing.join(" · ");
  const why: string[] = [];
  if (m.status === "preliminary") {
    if (m.researchAgents.length) {
      why.push(tr("Written without research: {list}", { list: m.researchAgents.map(a => tr(RESEARCH_WORDS[a] ?? a)).join(", ") }));
    }
    if (m.limitations.some(l => l.startsWith("Not written yet"))) why.push(tr("Some sections are still missing"));
  }
  const dotNote = [tr("Preliminary"), ...why].join(" · ");

  return (
    <section className={`wfd-m${running ? " is-running" : ""}`}>
      <div className="wfd-tools" role="toolbar" aria-label={tr("{name}: actions", { name: m.name })}>
        {running && <span className="spinner" role="status" aria-label={tr("Writing…")} />}
        {m.status === "preliminary" && (
          <span className="wfd-dot" tabIndex={0} data-tooltip={dotNote} aria-label={dotNote} />
        )}
        {onRefine && (
          <button type="button" className="wfd-btn" disabled={refineBusy}
            data-tooltip={tr("Refine")} aria-label={tr("Refine {name}", { name: m.name })}
            onClick={() => onRefine(heading, { text, missing: open || undefined })}>
            <IconSpark size={13} />
          </button>
        )}
        {onRerun && (
          <button type="button" className="wfd-btn" disabled={busy || running}
            data-tooltip={tr("Write again")} aria-label={tr("Write {name} again", { name: m.name })}
            onClick={rerun}>
            <IconRefresh size={13} />
          </button>
        )}
      </div>
      {m.sections.map(s => (
        <div key={s.label} className="doc-sheet">
          <div className="doc-body" dangerouslySetInnerHTML={{ __html: md(`## ${s.heading || s.label}\n\n${s.text}`) }} />
        </div>
      ))}
      {open && <p className="wfd-open" title={open}>{tr("Still open: {list}", { list: open })}</p>}
      {error && <p className="wfd-err" role="alert">{error}</p>}
    </section>
  );
}
