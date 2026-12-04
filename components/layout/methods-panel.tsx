"use client";

import { useMemo, useState } from "react";
import type { PanelSnapshot } from "@/lib/peer-context";
import type { DeliverableDoc } from "@/components/layout/deliverable-view";
import type { Deliverable } from "@/lib/deliverables";
import { draftPct, draftDocument, type DraftState, type MethodDraft } from "@/lib/method-draft";
import { md, handleCodeCopyClick } from "@/lib/markdown";
import { ArtifactActions, versionLine } from "@/components/layout/deliverable-rail";
import { IconArrow, IconCheck, IconChevronDown, IconDoc, IconLock, IconMinimise, IconSpark } from "@/components/layout/agxp-icons";
import { useT } from "@/lib/language";


/**
 * The right-hand side of the workspace, when it is not the Coach.
 *
 * Agreed with Patryk on 2026-10-09 (01:01:46): a newcomer who sees a
 * Consultant on the left and a Coach on the right is asked to understand two
 * agents before doing anything, so the right side opens on what is being
 * BUILT instead, and the Coach is one tab away.
 *
 * Two states, and the first replaces the second (Ana, 2026-10-15):
 *   - while the interview runs: the progress card and every question, always
 *     in view, the one being worked on breathing;
 *   - once the Transformation Concept exists: the questions are gone, the
 *     header carries the version and its actions, and the document itself fills
 *     the panel.
 *
 * Since 2026-12-04 (Ana) every method carries how much of it is already
 * generated — the first draft from the prompt, then whatever the consultant
 * refined in the chat ([[METHOD:]]) — what is still missing, and Refine, which
 * has the consultant explain the method and ask what makes it exact. Under the
 * methods the whole document: the consultant's [[DOC]] once there is one,
 * until then the draft put together method by method.
 */
export function MethodsPanel({ tabs, deliverable, draft, snap, onOpenDoc, onMinimise }: {
  /** Methods or Assistant — drawn in the header, inside the card. */
  tabs?: React.ReactNode;
  /** What the Consultant is working toward — its title and its questions. It
   *  depends on the agent's type, so the screen works it out. */
  deliverable: Deliverable;
  /** The first draft of each method, written in the background when the consultant was chosen. */
  draft?: DraftState | null;
  /** What the Consultant's panel last published: progress, document, controls. */
  snap: PanelSnapshot | undefined;
  /** Opens the document in the full reading view. */
  onOpenDoc: (doc: DeliverableDoc) => void;
  onMinimise?: () => void;
}) {
  const tr = useT();
  const d = deliverable;
  const rail = snap?.rail;
  const controls = snap?.controls;
  const doc = rail?.currentDoc ?? null;
  const busy = snap?.busy ?? false;
  /** The method opened in the list; the one the interview is on opens by itself. */
  const [open, setOpen] = useState<string | null>(null);

  // A plan may cover fewer stations than the full agenda; the agent says how many.
  const total = rail?.totalStations ?? d.stations.length;
  const stations = useMemo(() => d.stations.slice(0, total), [d.stations, total]);
  // What the plan leaves out: the stations past the ones this conversation has.
  const locked = d.stations.slice(stations.length);
  const finished = !!doc;
  // No method is "in progress" until the interview has begun: it is optional,
  // and the consultant drafts every method before asking anything.
  const nowIdx = finished ? -1 : (rail?.stationIdx ?? -1);

  const drafting = draft?.status === "pending";
  /** A newer draft is being written from the conversation; this one stays meanwhile. */
  const updating = !!draft?.updating;
  /** Each method as it stands: refined in the chat, else the first draft, else nothing yet. */
  const states = useMemo(() => {
    const byLabel = new Map((draft?.drafts ?? []).map(x => [x.label, x]));
    const refined = snap?.methods ?? {};
    return stations.map(s => {
      const r = refined[s.label.trim().toLowerCase()];
      const first = byLabel.get(s.label);
      const m: MethodDraft | null = r
        ? { label: s.label, text: r.text, pct: r.pct, missing: r.pct >= 100 ? undefined : first?.missing }
        : first ?? null;
      return { station: s, method: m, refined: !!r };
    });
  }, [stations, draft, snap?.methods]);
  const rated = useMemo(() => states.filter(x => x.method), [states]);
  const coverage = rated.length ? Math.round(rated.reduce((n, x) => n + draftPct(x.method!), 0) / rated.length) : null;

  const html = useMemo(() => (doc ? md(doc.content) : ""), [doc]);
  const draftHtml = useMemo(() => {
    if (doc || !rated.length) return "";
    return md(draftDocument(d.title, rated.map(x => x.method!), {
      missing: tr("Still missing"), draft: tr("First draft from your prompt. Refine a method to make it exact."),
    }));
  }, [doc, rated, d.title, tr]);

  return (
    <section className={`panel methods-panel${finished ? " is-ready" : ""}`} aria-labelledby="mp-title">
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
          {/* The document these methods add up to, and its version once there is one. */}
          <p className="mp-sub">{doc && rail ? `${d.title} · ${versionLine(rail.version, doc.createdAt, rail.restored, tr)}` : d.title}</p>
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
        {/* How much is generated: the methods together, then Refine all. */}
        {!finished && (drafting || coverage !== null) && (
          <div className="mp-cov" data-tour="rail">
            <div className="mp-cov-row">
              <span className="mp-cov-t">
                {drafting ? tr("Generating your consulting methods…")
                  : updating ? tr("Updating from your answers…")
                    : (draft?.basis ?? 0) > 0 ? tr("Generated from your conversation") : tr("Generated from your prompt")}
              </span>
              {!drafting && coverage !== null && <span className="mp-cov-pct">{coverage}%</span>}
            </div>
            <div className={`mp-cov-bar${drafting ? " is-wait" : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={drafting ? undefined : coverage ?? 0} aria-label={tr("How much of the methods is generated")}>
              <span style={{ width: `${drafting ? 30 : coverage ?? 0}%` }} />
            </div>
            {!drafting && controls && (
              <div className="mp-cov-actions">
                <p className="mp-cov-s">{tr("Open a method to see what is missing, or refine them one by one with your consultant.")}</p>
                {rail && rail.stationIdx < 0 && (
                  <button className="artf-cta" disabled={busy} onClick={controls.optimize}>
                    <IconSpark size={12} />{tr("Refine all methods")}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* The interview is optional (meeting 2026-11-20): until it is asked for,
            and when no draft could be written, the Cockpit offers it. */}
        {!finished && !drafting && coverage === null && rail && controls && rail.stationIdx < 0 && (
          <div className="mp-optimize" data-tour="rail">
            <p className="mp-optimize-t">{tr("Your consultant drafts every method from what you wrote. Answer a few questions to sharpen them.")}</p>
            <button className="artf-cta" disabled={busy} onClick={controls.optimize}>
              <IconSpark size={12} />{tr("Refine all methods")}
            </button>
          </div>
        )}

        {!finished && rail && controls && rail.stationIdx >= 0 && (
          <div className="mp-progress" data-tour={coverage === null && !drafting ? "rail" : undefined}>
            <div className="mp-progress-row">
              <span className="mp-progress-step">
                {`${tr("Step {n} of {total}", { n: rail.stationIdx + 1, total: rail.totalStations })} · ${rail.stationLabel}`}
              </span>
              <span className="mp-progress-pct">{Math.round(snap?.pct ?? 0)}%</span>
            </div>
            <div className="artf-bar" style={{ ["--dr-steps" as string]: rail.totalStations }}>
              <span style={{ ["--p" as string]: `${Math.max(0, Math.min(100, snap?.pct ?? 0))}%` }} />
            </div>
          </div>
        )}

        <ol className="mp-steps" data-tour="methods">
          {states.map(({ station: s, method: m, refined }, i) => {
            const pct = m ? draftPct(m) : null;
            const state = i < nowIdx || pct === 100 ? "done" : i === nowIdx ? "now" : "todo";
            const expanded = open === s.label || (open === null && state === "now");
            const detailId = `mp-d-${i}`;
            return (
              <li key={s.label} className={`mp-step ${state}${expanded ? " is-open" : ""}`} aria-current={state === "now" ? "step" : undefined}>
                <span className="mp-node" aria-hidden="true">
                  {state === "done" && <IconCheck size={11} />}
                </span>
                <span className="mp-step-t">
                  <button type="button" className="mp-step-row" aria-expanded={expanded} aria-controls={detailId}
                    onClick={() => setOpen(expanded ? (state === "now" ? "" : null) : s.label)}>
                    <span className="mp-step-l">{s.label}</span>
                    {pct !== null
                      ? <span className={`mp-pct${refined ? " is-refined" : ""}`} aria-label={tr("{n}% generated", { n: pct })}>
                          <span className="pct-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>{pct}%
                        </span>
                      : drafting ? <span className="mp-pct is-wait" aria-hidden="true" /> : null}
                    <IconChevronDown size={12} className="mp-chev" />
                  </button>
                  {expanded && (
                    <span className="mp-detail" id={detailId}>
                      {m ? <span className="mp-step-d">{m.text}</span>
                        : drafting ? <span className="mp-step-d is-wait" aria-hidden="true" />
                          : s.note && <span className="mp-step-n">{s.note}</span>}
                      {m?.missing && (
                        <span className="mp-miss"><b>{tr("Still missing")}:</b> {m.missing}</span>
                      )}
                      <span className="mp-detail-actions">
                        {controls && (
                          <button type="button" className="mp-refine" disabled={busy}
                            onClick={() => controls.refine(s.label, m ? { text: m.text, missing: m.missing } : undefined)}>
                            <IconSpark size={11} />{refined ? tr("Refine further") : tr("Refine")}
                          </button>
                        )}
                        {/* Only on the step being worked on (Ana 2026-11-19). */}
                        {state === "now" && rail?.canSkip && controls && (
                          <button className="step-skip-btn mp-skip" disabled={busy} onClick={controls.skip}>
                            {tr("Skip this step")}<IconArrow size={12} />
                          </button>
                        )}
                      </span>
                    </span>
                  )}
                </span>
                <span className="visually-hidden">{tr(state === "done" ? ", done" : state === "now" ? ", in progress" : ", not yet")}</span>
              </li>
            );
          })}
          {locked.map(s => (
            <li key={s.label} className="mp-step locked">
              <span className="mp-node" aria-hidden="true"><IconLock size={11} /></span>
              <span className="mp-step-t">
                <span className="mp-step-l">{s.label}</span>
              </span>
              <span className="visually-hidden">{tr(", locked on this plan")}</span>
            </li>
          ))}
        </ol>

        {locked.length > 0 && (
          <p className="mp-unlock">
            <IconLock size={12} />
            {finished
              ? tr(locked.length === 1 ? "This is the short version. Unlock the other step and the full document by upgrading." : "This is the short version. Unlock the other {n} steps and the full document by upgrading.", { n: locked.length })
              : tr(locked.length === 1 ? "1 more step unlocks by upgrading." : "{n} more steps unlock by upgrading.", { n: locked.length })}
          </p>
        )}

        {/* The whole document, under the methods. */}
        {!doc && !draftHtml && drafting && (
          <div className="mp-docwrap" aria-busy="true">
            <div className="mp-doc-h"><IconDoc size={13} /><span>{tr("Generated document")}</span>
              <span className="mp-doc-upd" role="status"><span className="spinner" aria-hidden="true" />{tr("Writing…")}</span></div>
            <div className="mp-doc-wait" aria-hidden="true"><i /><i /><i /><i /></div>
          </div>
        )}
        {(doc || draftHtml) && (
          <div className="mp-docwrap" data-tour="document">
            <div className="mp-doc-h">
              <IconDoc size={13} />
              <span>{doc ? d.title : tr("Generated document")}</span>
              {!doc && updating && <span className="mp-doc-upd" role="status"><span className="spinner" aria-hidden="true" />{tr("Updating…")}</span>}
              {!doc && controls && (
                <button className="artf-cta mp-generate" disabled={busy} onClick={controls.generate}>
                  <IconSpark size={12} />{tr("Create the full document")}
                </button>
              )}
            </div>
            <div className={`mp-doc${doc ? "" : " is-draft"}`} onClick={handleCodeCopyClick}>
              <div className="doc-sheet">
                <div className="doc-body" dangerouslySetInnerHTML={{ __html: doc ? html : draftHtml }} />
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
