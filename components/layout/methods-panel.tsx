"use client";

import { useMemo } from "react";
import type { PanelSnapshot } from "@/lib/peer-context";
import type { DeliverableDoc } from "@/components/layout/deliverable-view";
import type { Deliverable } from "@/lib/deliverables";
import { draftPct, type DraftState } from "@/lib/method-draft";
import { ArtifactActions, versionLine } from "@/components/layout/deliverable-rail";
import { IconMinimise, IconSpark } from "@/components/layout/agxp-icons";
import { md, handleCodeCopyClick } from "@/lib/markdown";
import { useT } from "@/lib/language";
import { WorkflowDocument } from "@/components/layout/workflow-status";
import { progressCounts, type WorkflowView } from "@/lib/workflow-view";

/**
 * The right-hand side of the workspace, when it is not the Assistant: the
 * document (Ana, 2026-12-04: "I want to see only the document").
 *
 * Agreed with Patryk on 2026-10-09: the right side opens on what is being
 * BUILT, and the second agent is one tab away. Since 2026-12-04 what is built
 * is one document whose sections are the consultant's methods, each explained
 * — what the method does, what it already says for this project, how much of
 * it is there and what is missing — with Refine (the consultant explains it
 * and asks what makes it exact) and Skip for now on every section. The
 * document is written from the first prompt, and again from the whole
 * conversation after every finished Refine (new-task-screen.tsx), so it gets
 * better until the person has what they came for. Between two rewrites a
 * method the consultant sharpened in the chat ([[METHOD:]]) shows its newer text.
 *
 * It arrives formatted (Ana, 2026-12-04: no "Create the formatted document"
 * button). A [[DOC]] the consultant writes when asked in the chat still shows
 * in the header with its version, Open and the rest.
 */
export function MethodsPanel({ tabs, deliverable, draft, snap, onOpenDoc, onMinimise, onSkip, onRetry, workflow, onRerun }: {
  /** Methods or Assistant — drawn in the header, inside the card. */
  tabs?: React.ReactNode;
  /** What the Consultant is working toward — its title and its methods. */
  deliverable: Deliverable;
  /** The document's text, method by method, and which methods are put aside. */
  draft?: DraftState | null;
  /** What the Consultant's panel last published: document, controls, refinements. */
  snap: PanelSnapshot | undefined;
  /** Opens the consultant's formatted document in the full reading view. */
  onOpenDoc: (doc: DeliverableDoc) => void;
  onMinimise?: () => void;
  /** Skip for now, and bringing a method back. */
  onSkip?: (label: string, skip: boolean) => void;
  /** The document could not be written: ask for it again. */
  onRetry?: () => void;
  /**
   * A project started through the workflow (2026-12-11): the document is its
   * methods' validated results, each with quiet buttons beside it.
   */
  workflow?: WorkflowView | null;
  /** Runs one method of the workflow again. */
  onRerun?: (methodId: string) => Promise<void>;
  /** Sends one round of the follow-up questions (null: skip it). */
}) {
  const tr = useT();
  const d = deliverable;
  const rail = snap?.rail;
  const controls = snap?.controls;
  const doc = rail?.currentDoc ?? null;
  const busy = snap?.busy ?? false;

  const writing = draft?.status === "pending";
  const updating = !!draft?.updating;
  const skipped = useMemo(() => new Set(draft?.skipped ?? []), [draft?.skipped]);

  /** The document's sections, in its order, each with what the draft wrote for it. */
  const sections = useMemo(() => {
    const byLabel = new Map((draft?.drafts ?? []).map(x => [x.label, x]));
    return d.sections.map(s => ({ title: s.title, part: byLabel.get(s.title) ?? null }));
  }, [d.sections, draft]);
  const written = sections.filter(x => x.part);
  const rated = written.filter(x => !skipped.has(x.title));
  const coverage = rated.length ? Math.round(rated.reduce((n, x) => n + draftPct(x.part!), 0) / rated.length) : null;
  // A workflow project says only while it works how far it is; the rest is the document.
  const wf = workflow && workflow.status === "running" ? progressCounts(workflow) : null;

  return (
    <section className={`panel methods-panel${doc ? " is-ready" : ""}`} aria-labelledby="mp-title">
      <header className="mp-head">
        <div className="mp-head-row">
          {tabs}
          {onMinimise && (
            <button className="head-min mp-tool" onClick={onMinimise}
              data-tooltip={tr("Fold away")} aria-label={tr("Fold this panel away")}>
              <IconMinimise size={14} />
            </button>
          )}
        </div>
        <div className="mp-head-txt">
          <h2 id="mp-title" className="mp-title">{tr("Consulting Methods")}</h2>
          <p className="mp-sub">
            {workflow ? (wf ? tr("Writing your document… {done} of {total}", { done: String(wf.done + wf.preliminary), total: String(wf.total) }) : "") : writing ? tr("Writing your document…")
              : updating ? tr("Rewriting with what you added…")
                : coverage !== null ? tr("{n}% complete", { n: coverage }) : ""}
            {doc && rail ? `${coverage !== null ? " · " : ""}${versionLine(rail.version, doc.createdAt, rail.restored, tr)}` : ""}
          </p>
        </div>

        {doc && rail && controls && (
          <div className="mp-actions">
            <ArtifactActions
              sending={busy}
              versions={rail.versions}
              current={rail.version}
              onOpen={() => onOpenDoc(doc)}
              onRegenerate={controls.regenerate}
              onOpenVersion={controls.openVersion}
              onRestoreVersion={controls.restoreVersion}
            />
          </div>
        )}
      </header>

      <div className="mp-body">
        <article className="gd mp-doc" data-tour="document" aria-busy={writing || updating || undefined} onClick={handleCodeCopyClick}>
          {/* Written in the background from the first prompt: until it lands, its shape. */}
          {!workflow && !written.length && draft?.status === "failed" && (
            <div className="gd-failed" role="alert">
              <p>{tr("Your document could not be written just now.")}</p>
              {onRetry && <button type="button" className="gd-mini is-refine" onClick={onRetry}>{tr("Try again")}</button>}
            </div>
          )}
          {workflow && (
            <WorkflowDocument workflow={workflow} onRerun={onRerun}
              onRefine={controls ? (label, part) => controls.refine(label, part) : undefined} refineBusy={busy} />
          )}
          {!workflow && written.map(({ title, part }) => {
            const m = part!;
            const heading = m.heading || title;
            if (skipped.has(title)) {
              return (
                <section key={title} className="gd-sec is-skipped">
                  <span className="gd-skipped-h">{heading}</span>
                  <span className="gd-skipped">{tr("Skipped for now")}</span>
                  <button type="button" className="gd-mini" onClick={() => onSkip?.(title, false)}>{tr("Bring back")}</button>
                </section>
              );
            }
            const pct = draftPct(m);
            return (
              <section key={title} className="gd-sec">
                {/* The section as the document draws it: its block, its sentence, its bullets. */}
                <div className="doc-sheet">
                  <div className="doc-body" dangerouslySetInnerHTML={{ __html: md(`## ${heading}\n\n${m.text}`) }} />
                </div>
                <div className="gd-bar">
                  <span className="gd-pct" title={m.missing ? `${tr("Still missing")}: ${m.missing}` : undefined}
                    aria-label={tr("{n}% generated", { n: pct })}>
                    <span className="pct-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>{pct}%
                  </span>
                  {m.missing && <span className="gd-miss">{m.missing}</span>}
                  {controls && (
                    <button type="button" className="gd-mini is-refine" disabled={busy}
                      onClick={() => controls.refine(heading, { text: m.text, missing: m.missing })}>
                      <IconSpark size={10} />{tr("Refine")}
                    </button>
                  )}
                  {onSkip && (
                    <button type="button" className="gd-mini" onClick={() => onSkip(title, true)}>
                      {tr("Skip for now")}
                    </button>
                  )}
                </div>
              </section>
            );
          })}
          {/* Still being written: the next sections' shape under the ones already there. */}
          {writing && !workflow && (
            <div className="gd-wait" aria-hidden="true">
              {[0, 1, 2, 3].slice(0, written.length ? 1 : 4).map(i => <span key={i}><i /><i /><i /></span>)}
            </div>
          )}
        </article>
      </div>
    </section>
  );
}
