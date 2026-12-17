"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useT } from "@/lib/language";
import { MAX_ANSWER, openRound, phase, type FollowUp, type Questionnaire } from "@/lib/questionnaire";

/**
 * The questionnaire, in the chat (Ana, 2026-12-15). The consultant opens with a
 * greeting and asks the person to go through a short questionnaire so the
 * document can be as exact as possible; after that it only answers questions.
 *
 * It is drawn like the question card in Claude: one question at a time, the
 * answers as numbered rows (a tick for several, a dot for one), a last row
 * "Something else" with a field of its own, and Back / Next underneath — in the
 * app's own colours. Nothing here blocks the composer: the person can write to
 * the consultant at any time, skip a question, or skip the lot.
 *
 * The greeting and the card are in the app's language (German or English, from
 * the language setting), not the model's: the questions themselves are written
 * by the model in the language of the person's prompt.
 *
 * Read from the workflow view, so it follows Supabase Realtime like the document.
 */

type Draft = { picked: string[]; own: string };
type Answers = Record<string, string[]> | null;

export function ChatQuestionnaire({ questionnaire, writing = false, closed = false, onSend }: {
  questionnaire: Questionnaire | null;
  /** The methods are still being written; the questionnaire is made from what they leave open. */
  writing?: boolean;
  /** Every method is written (again, after the answers): the document is as complete as it gets. */
  closed?: boolean;
  /** The answers (question id → what was picked or written), or null to skip the round. */
  onSend: (round: number, answers: Answers) => Promise<void>;
}) {
  const tr = useT();
  const state = phase(questionnaire);

  if (state === "reviewing") {
    return (
      <div className="msg-agent cq-note" role="status" aria-live="polite">
        <div className="txt"><span className="spinner" aria-hidden="true" />{tr("Working your answers into the document…")}</div>
      </div>
    );
  }
  const round = openRound(questionnaire);
  if (!round) {
    // One questionnaire, made once the methods are written (Ana, 2026-12-15).
    // Until it exists the person sees that it is coming; afterwards, once the
    // answers are worked in, that everything is filled in.
    const empty = (questionnaire?.rounds.length ?? 0) === 0;
    if (empty && writing) {
      return (
        <div className="msg-agent cq-note" role="status" aria-live="polite">
          <div className="txt"><span className="spinner" aria-hidden="true" />{tr("Your methods are being generated now. As soon as they're ready, I'll ask you a few short questions so we can complete every one of them.")}</div>
        </div>
      );
    }
    if (empty && questionnaire && !questionnaire.checked) {
      return (
        <>
          <MethodsTip />
          <div className="msg-agent cq-note" role="status" aria-live="polite">
            <div className="txt"><span className="spinner" aria-hidden="true" />{tr("Your methods are ready. I'm putting together a few short questions so we can complete every one of them.")}</div>
          </div>
        </>
      );
    }
    const answeredAny = (questionnaire?.rounds ?? []).some(r => Object.keys(r.answers).length > 0);
    return closed && answeredAny ? (
      <div className="msg-agent cq-note" role="status">
        <div className="txt">{tr("Everything is filled in now. Ask me about any method, or use Refine to have one explained.")}</div>
      </div>
    ) : null;
  }
  return (
    <>
      <MethodsTip />
      <Round key={round.round} round={round.round} questions={round.questions} onSend={onSend} />
    </>
  );
}

/**
 * What the buttons beside each method do, said once the first draft of every
 * method is written and before the questions appear (Ana, 2026-12-17).
 */
function MethodsTip() {
  const tr = useT();
  return (
    <div className="msg-agent cq-note cq-tip" role="note">
      <div className="txt">{tr("Tip: tap + next to a method to refine it — I'll explain it more closely. Tap ↻ to have it rewritten once you've given me more information.")}</div>
    </div>
  );
}

const NUMBER_KEYS = "123456789";

function Round({ round, questions, onSend }: {
  round: number;
  questions: FollowUp[];
  onSend: (round: number, answers: Answers) => Promise<void>;
}) {
  const tr = useT();
  const base = useId();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState<"send" | "skip" | null>(null);
  const [error, setError] = useState("");
  const advance = useRef<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // A new round arrives below the conversation: bring it into view once.
  useEffect(() => { wrap.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, []);
  useEffect(() => () => { if (advance.current !== null) window.clearTimeout(advance.current); }, []);

  const q = questions[step];
  const last = step === questions.length - 1;
  const of = (id: string): Draft => draft[id] ?? { picked: [], own: "" };
  const change = (id: string, next: Partial<Draft>) => setDraft(d => ({ ...d, [id]: { ...of(id), ...next } }));
  const answerOf = (f: FollowUp): string[] => {
    const d = of(f.id);
    return [...d.picked, d.own.trim()].filter(Boolean);
  };
  const count = questions.filter(f => answerOf(f).length > 0).length;
  const d = of(q.id);

  const go = (to: number) => setStep(Math.min(Math.max(to, 0), questions.length - 1));

  function pick(option: string) {
    const on = d.picked.includes(option);
    if (q.kind === "single") {
      // One answer: choosing replaces the written one too, and moves on.
      change(q.id, { picked: on ? [] : [option], own: on ? d.own : "" });
      if (!on && !last) {
        if (advance.current !== null) window.clearTimeout(advance.current);
        advance.current = window.setTimeout(() => go(step + 1), 220);
      }
    } else {
      change(q.id, { picked: on ? d.picked.filter(o => o !== option) : [...d.picked, option] });
    }
  }

  function write(text: string) {
    // Typing in "Something else" on a single question replaces the pick.
    change(q.id, q.kind === "single" && text.trim() ? { own: text, picked: [] } : { own: text });
  }

  async function send(skip: boolean) {
    setBusy(skip ? "skip" : "send");
    setError("");
    try {
      await onSend(round, skip ? null : Object.fromEntries(questions.map(f => [f.id, answerOf(f)] as const).filter(([, a]) => a.length)));
      // The card goes away by itself: the workflow changes and this round is no longer open.
    } catch (e) {
      setError(e instanceof Error ? tr(e.message) : tr("Try again later."));
      setBusy(null);
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    // Number keys pick the row, like in Claude — but never while typing in a field.
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = NUMBER_KEYS.indexOf(e.key);
    if (i >= 0 && q.kind !== "text" && q.options[i]) { e.preventDefault(); pick(q.options[i]); }
  }

  const qid = `${base}-q`;
  const own = d.own;
  return (
    <div className="msg-agent cq-wrap" ref={wrap}>
      <div className="txt cq-hello">
        <p>
          {tr("Hello and welcome! Your first draft is written. To make the document as complete and accurate as possible, please go through this one short questionnaire: when you send it, everything gets filled in at once. It takes about a minute, and every question is optional.")}
        </p>
      </div>

      <section className="cq" aria-labelledby={qid} onKeyDown={onKeyDown}>
        <header className="cq-head">
          <span className="cq-tag">{tr("Question {i} of {n}", { i: step + 1, n: questions.length })}</span>
          <span className="cq-nav">
            <button type="button" className="cq-arrow" aria-label={tr("Previous question")} disabled={step === 0 || busy !== null} onClick={() => go(step - 1)}>‹</button>
            <button type="button" className="cq-arrow" aria-label={tr("Next question")} disabled={last || busy !== null} onClick={() => go(step + 1)}>›</button>
          </span>
        </header>

        <p id={qid} className="cq-q">{q.label}</p>
        {q.why && <p className="cq-why">{q.why}</p>}

        {/* Every question looks the same: numbered answer rows, then a last row where the person
            can write their own words when none of the options fits (a question without
            options is just that row). */}
        {(
          <ul className="cq-opts" role={q.kind === "single" ? "radiogroup" : "group"} aria-labelledby={qid}>
            {q.options.map((o, i) => {
              const on = d.picked.includes(o);
              return (
                <li key={o}>
                  <button type="button" className="cq-opt" role={q.kind === "single" ? "radio" : "checkbox"} aria-checked={on}
                    disabled={busy !== null} onClick={() => pick(o)}>
                    <span className="cq-n" aria-hidden="true">{i + 1}</span>
                    <span className="cq-opt-t">{o}</span>
                    <span className={`cq-mark ${q.kind === "single" ? "is-radio" : "is-check"}`} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
            <li>
              <label className={`cq-opt cq-other${own.trim() ? " is-on" : ""}`}>
                <span className="cq-n" aria-hidden="true">{Math.min(q.options.length + 1, 9)}</span>
                <input className="cq-other-in" type="text" maxLength={MAX_ANSWER} disabled={busy !== null}
                  placeholder={q.options.length ? tr("Something else") : tr("Write your answer")} aria-label={`${q.label} — ${tr("Something else")}`}
                  value={own} onChange={e => write(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (!last) go(step + 1); } }} />
              </label>
            </li>
          </ul>
        )}

        <footer className="cq-foot">
          <button type="button" className="cq-skip" disabled={busy !== null} onClick={() => send(true)}>
            {tr("Skip questionnaire")}
          </button>
          <span className="cq-foot-r">
            {last ? (
              <button type="button" className="cq-primary" disabled={busy !== null || count === 0} onClick={() => send(false)}>
                {busy === "send" && <span className="spinner" aria-hidden="true" />}
                {count > 0 ? tr("Send {n} answers", { n: count }) : tr("Send answers")}
              </button>
            ) : (
              <button type="button" className="cq-primary" disabled={busy !== null} onClick={() => go(step + 1)}>
                {answerOf(q).length > 0 ? tr("Next") : tr("Skip question")}
              </button>
            )}
          </span>
        </footer>
        {error && <p className="cq-err" role="alert">{error}</p>}
      </section>
    </div>
  );
}
