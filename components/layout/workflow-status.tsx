"use client";

import { useState } from "react";
import { useT } from "@/lib/language";
import { md } from "@/lib/markdown";
import { hasResult, type MethodSource, type MethodView, type WorkflowView } from "@/lib/workflow-view";
import { dismissFinding } from "@/lib/workflow-client";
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
 *
 * Under a method written from web research: its sources, folded away in one
 * quiet line ("Sources · 7"). Open, each finding with its status and its
 * pages (the host always visible), and a × that marks it as not relevant —
 * the method is then written again without it (2026-12-17).
 */

const RUNNING: MethodStatus[] = ["queued", "waiting_for_dependencies", "researching", "generating"];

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
        <WorkflowMethod key={m.methodId} m={m} projectId={workflow.projectId} onRerun={onRerun} onRefine={onRefine} refineBusy={refineBusy} />
      ))}
    </>
  );
}

function WorkflowMethod({ m, projectId, onRerun, onRefine, refineBusy }: {
  m: MethodView;
  projectId: string;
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
              <><span className="spinner" aria-hidden="true" />{
                m.status === "generating" ? tr("Writing…")
                  : m.status === "researching" || m.researching ? tr("Researching…")
                    : tr("Coming up")
              }</>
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
    // The limitation names what it actually lacked ("Written without research: Competitors, Market").
    const lacked = m.limitations.find(l => l.startsWith("Written without research:"));
    const agents = lacked ? lacked.slice(lacked.indexOf(":") + 1).split(",").map(x => x.trim()).filter(Boolean) : [];
    if (agents.length) why.push(tr("Written without research: {list}", { list: agents.map(a => tr(a)).join(", ") }));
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
      <MethodSources projectId={projectId} sources={m.sources} />
      {error && <p className="wfd-err" role="alert">{error}</p>}
    </section>
  );
}

const STATUS_WORDS: Record<MethodSource["status"], string> = {
  supported_by_source: "Supported by source",
  unverified: "Unverified",
  estimated: "Estimate",
  unknown: "Not public",
};

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

/** The research a method was written from: one folded line, then each finding with its pages. */
function MethodSources({ projectId, sources }: { projectId: string; sources: MethodSource[] }) {
  const tr = useT();
  const [hidden, setHidden] = useState<string[]>([]);
  const [error, setError] = useState("");
  const shown = sources.filter(s => !s.dismissed && !hidden.includes(s.findingId));
  if (!shown.length) return null;

  async function dismiss(id: string) {
    setError("");
    setHidden(h => [...h, id]);
    try { await dismissFinding(projectId, id); }
    catch (e) {
      setHidden(h => h.filter(x => x !== id));
      setError(e instanceof Error ? tr(e.message) : tr("Try again later."));
    }
  }

  return (
    <details className="wfd-src">
      <summary>{tr("Sources · {n}", { n: String(shown.length) })}</summary>
      <ul>
        {shown.map(s => (
          <li key={s.findingId}>
            <span className={`wfd-src-tag is-${s.status}`}>{tr(STATUS_WORDS[s.status])}</span>
            <span className="wfd-src-claim">{s.entity ? <b>{s.entity}: </b> : null}{s.claim}</span>
            {s.pages.map(p => (
              <a key={p.url} href={p.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                className="wfd-src-link" title={p.title || p.url}>
                {hostOf(p.url)}
              </a>
            ))}
            {s.retrievedAt && <span className="wfd-src-date">{s.retrievedAt.slice(0, 10)}</span>}
            <button type="button" className="wfd-src-x" onClick={() => dismiss(s.findingId)}
              data-tooltip={tr("Not relevant — write without it")} aria-label={tr("Mark as not relevant")}>×</button>
          </li>
        ))}
      </ul>
      {error && <p className="wfd-err" role="alert">{error}</p>}
    </details>
  );
}
