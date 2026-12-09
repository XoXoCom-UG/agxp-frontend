"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Agent } from "@/lib/agents";
import { TYPE_CATALOG } from "@/lib/agent-types";
import { methodBlurb } from "@/lib/method-labels";
import { PROMPT_TEMPLATES, templateText, caretFor, nextField, firstEmptyField, cleanPrompt, type PromptTemplate } from "@/lib/prompt-templates";
import { SUCCESS_EXAMPLES, type SuccessExample } from "@/lib/success-examples";
import { signalsOf, SIGNALS, type SignalId } from "@/lib/command-signals";
import { QUICK_QUESTIONS, composeQuick, type QuickAnswers } from "@/lib/quick-start";
import { requestStartPlan, requestMethodDraft, templateById, StartError } from "@/lib/start-flow";
import { loadEntitlement } from "@/lib/entitlement";
import { placesToFree } from "@/lib/active-limit";
import { ArchiveChoiceDialog } from "@/components/layout/archive-choice-dialog";
import { UpgradeButton } from "@/components/layout/upgrade-button";
import { draftPct, draftCoverage, DRAFT_FORMAT, type DraftState } from "@/lib/method-draft";
import type { StartPlan } from "@/lib/start-plan";
import { describeDbError } from "@/lib/db-error";
import { useT } from "@/lib/language";
import { AgentMascot } from "@/components/layout/agent-mascot";
import { IconAlert, IconArrow, IconBack, IconList, IconSearch, IconSpark, IconX } from "@/components/layout/agxp-icons";

/** What the screen needs to put the team into the project. */
/** `archive`: the consultants the person chose to archive, with their projects, to make room (empty below the limit). */
export interface Activation { prompt: string; plan: StartPlan; archive: string[] }

/** What the right-hand side shows besides its own state: a page a Prompt Pad button opened. */
type Page = "home" | "library" | "glossary";
/** Writing → the consultant being chosen → the consultant shown, waiting for Start → the project opening. */
type Phase = "write" | "choosing" | "chosen" | "starting";

const MAX = 6000;

/**
 * The start screen, simplified on the user journey of 3.12. (Mural "Feedback
 * 3.12.": "viel zu viele Funktionalitäten und viel zu viele Dinge auf einmal").
 *
 * Left, "Prompt Pad | Consultant". The Prompt Pad is one empty field and Run —
 * no heading, no reading of what is missing while you type — with three
 * buttons under it: Prompt Library, Consulting Methods, and "Not sure what to
 * write?" (the quick questions, which took the Assistant button's place).
 * After Run the Consultant tab shows the one consultant the app generated and
 * its methods. The app decides the consultant and its methods; there is no
 * choice between consultants and no customizing (both later features).
 *
 * Right, no headings and no tabs. Until the first prompt one quiet sentence;
 * a Prompt Pad button opens its page here under its own name; after Run, how
 * much of what the consultant needs came from the prompt, what is still
 * missing, and Start. Nothing on either side scrolls the page.
 */
export function StartWorkspace({ agents, onActivate, onDraft }: {
  agents: Agent[];
  /** Puts the team into the project and opens the chat. Throws on failure. */
  onActivate: (a: Activation) => Promise<void>;
  /** The first method draft, written in the background once the consultant is chosen. */
  onDraft?: (draft: DraftState | null) => void;
}) {
  const tr = useT();
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("write");
  const [plan, setPlan] = useState<StartPlan | null>(null);
  /** The quick questions, one at a time, instead of the field. */
  const [quick, setQuick] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The error is the month's projects being used up: it offers the next plan. */
  const [quota, setQuota] = useState(false);
  /** At the plan's limit: the window asking which projects to archive. */
  const [limit, setLimit] = useState<{ need: number; max: number; label: string } | null>(null);
  const [left, setLeft] = useState<"pad" | "consultant">("pad");
  const [page, setPage] = useState<Page>("home");
  /** Below ~1000px only one side is drawn: which one. */
  const [pane, setPane] = useState<"left" | "right">("left");
  /** The method draft, shown here too: what the prompt already gave each method. */
  const [draft, setDraft] = useState<DraftState | null>(null);
  const showDraft = (d: DraftState | null) => { setDraft(d); onDraft?.(d); };

  const areaRef = useRef<HTMLTextAreaElement>(null);
  const prompt = cleanPrompt(text);
  const ready = prompt.length > 0 && text.length <= MAX && phase === "write";
  // Where the caret goes after a list, an example or a restored prompt is written in.
  const caretAt = useRef<number | null>(null);

  // What was typed survives a reload or a wander to History and back: kept in
  // this browser for this account (lib/user-scope.ts drops it on sign-out),
  // read after mount so the server render stays the same, gone once Start opened the project.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const kept = readPrompt();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (kept) { caretAt.current = kept.length; setText(kept); }
  }, []);
  useEffect(() => {
    if (!restored.current) return;
    const t = window.setTimeout(() => keepPrompt(text), 400);
    return () => window.clearTimeout(t);
  }, [text]);

  useEffect(() => {
    const el = areaRef.current;
    if (caretAt.current === null || !el) return;
    const at = caretAt.current;
    caretAt.current = null;
    el.focus();
    el.setSelectionRange(at, at);
  }, [text, pane, left, quick]);

  /** A Prompt Pad button opens its page on the right; pressed again, it goes back. */
  function openPage(p: Page) {
    const same = page === p;
    setPage(same ? "home" : p);
    setPane(same ? "left" : "right");
  }
  function closePage() {
    setPage("home");
    setPane("left");
  }

  /** Writes into the field: below what is there, or alone when it is empty. */
  function write(block: string, caretInBlock: number) {
    const head = text.trimEnd();
    caretAt.current = (head ? head.length + 2 : 0) + caretInBlock;
    setText(head ? `${head}\n\n${block}` : block);
    setQuick(false);
    setPage("home");
    setLeft("pad");
    setPane("left");
  }
  const pickList = (t: PromptTemplate) => {
    const list = templateText(t, tr);
    write(list, firstEmptyField(list) ?? list.length);
  };
  const pickExample = (x: SuccessExample) => {
    const p = tr(x.prompt);
    write(p, p.length);
  };

  // The newest draft request: an older one that lands late is dropped.
  const draftRun = useRef(0);
  /** Writes the first draft of every method in the background. Never blocks, never shows an error. */
  function beginDraft(p: string, kind: string) {
    const run = ++draftRun.current;
    showDraft({ kind, status: "pending", drafts: [] });
    requestMethodDraft(p, kind, partial => { if (run === draftRun.current) showDraft({ kind, status: "pending", drafts: partial }); })
      .then(drafts => { if (run === draftRun.current) showDraft({ kind, status: "ready", drafts, format: DRAFT_FORMAT }); })
      .catch(() => { if (run === draftRun.current) showDraft({ kind, status: "failed", drafts: [] }); });
  }

  /** Run: the consultant is chosen and shown; the methods are drafted meanwhile. `given` is a prompt the quick questions wrote. */
  async function run(given?: string) {
    const p = given !== undefined ? cleanPrompt(given) : prompt;
    if (!p || p.length > MAX || phase !== "write") return;
    setError(null);
    setQuota(false);
    setPlan(null);
    setPhase("choosing");
    setPage("home");
    draftRun.current++;
    showDraft(null);
    try {
      const chosen = await requestStartPlan(p);
      setPlan(chosen);
      beginDraft(p, chosen.kind);
      setPhase("chosen");
      setLeft("consultant");
      setPane("left");
    } catch (e) {
      setError(e instanceof StartError ? tr(e.message) : describeDbError(e, "Choosing a consultant"));
      setPhase("write");
    }
  }

  /**
   * Start: every project gets a consultant of its own (meeting 2026-12-04). At
   * the plan's limit the window asks which project to archive first; below it
   * the team goes straight into the project and the prompt becomes the first message.
   */
  async function start() {
    if (!plan || phase !== "chosen") return;
    setError(null);
    setQuota(false);
    setPhase("starting");
    try {
      // Fresh: a count from half a minute ago may not include the last project.
      const { plan: account, projectsLeft } = await loadEntitlement(true);
      // The month's projects come first: archiving one gives none of them back,
      // so the window would ask for a choice that cannot help.
      if (projectsLeft <= 0) {
        setError(tr("You have used all {n} projects of the {plan} plan this month. More come on the 1st.", { n: String(account.projects), plan: account.label }));
        setQuota(true);
        setPhase("chosen");
        return;
      }
      const need = placesToFree(agents, account.maxAgents);
      if (need > 0) {
        setLimit({ need, max: account.maxAgents, label: account.label });
        setPhase("chosen");
        return;
      }
    } catch { /* unknown plan: try, and let the database say no if it must */ }
    await activate([]);
  }

  async function activate(archive: string[]) {
    if (!plan) return;
    setLimit(null);
    setError(null);
    setQuota(false);
    setPhase("starting");
    try {
      await onActivate({ prompt, plan, archive });
      keepPrompt("");
    } catch (e) {
      setQuota((e as { name?: string })?.name === "QuotaError");
      setError(e instanceof StartError ? tr(e.message) : describeDbError(e, "Starting the consultant"));
      setPhase("chosen");
    }
  }

  /** Back to the Prompt Pad to change the prompt: the choice is made again on the next Run. */
  function editPrompt() {
    draftRun.current++;
    showDraft(null);
    setPlan(null);
    setPhase("write");
    setLeft("pad");
    setPage("home");
    setPane("left");
    caretAt.current = text.length;
  }

  const pageTitle = page === "library" ? tr("Prompt Library") : page === "glossary" ? tr("Consulting Methods") : null;

  return (
    <main id="main-content" tabIndex={-1} className="workspace start-ws"
      data-active={pane === "left" ? "consultant" : "coach"} data-coach="split">
      <h1 className="visually-hidden">{tr("New project")}</h1>

      <div className="slot" data-role="consultant" style={{ flexGrow: 1.2 }}>
        <section className="panel pp" aria-label={tr("Prompt Pad")}>
          <header className="sw-head">
            <div className="sw-tabs" role="tablist" aria-label={tr("Prompt Pad")}>
              <button type="button" role="tab" className="sw-tab" aria-selected={left === "pad"}
                onClick={() => setLeft("pad")}>{tr("Prompt Pad")}</button>
              <button type="button" role="tab" className="sw-tab" aria-selected={left === "consultant"}
                disabled={!plan} onClick={() => plan && setLeft("consultant")}>{tr("Consultant")}</button>
            </div>
          </header>

          {left === "pad" && quick ? (
            <QuickStart onCancel={() => setQuick(false)}
              onDone={p => { setQuick(false); setText(p); void run(p); }} />
          ) : left === "pad" ? (
            <div className="pp-col">
              <div className="pp-work">
                <div className="pp-paper" data-busy={phase === "choosing" || undefined} data-tour="prompt-pad">
                  <label htmlFor="pp-area" className="visually-hidden">{tr("Where do you need advice?")}</label>
                  <textarea id="pp-area" ref={areaRef} className="pp-area" value={text} maxLength={MAX}
                    readOnly={phase === "choosing" || phase === "starting"} spellCheck autoFocus
                    placeholder={tr("Type here to get an initial AgentiX consultation…")}
                    onChange={e => { setText(e.target.value); if (phase === "chosen") editPrompt(); }}
                    onClick={e => {
                      // A click on a list line's label lands where its answer goes.
                      const el = e.currentTarget;
                      if (el.selectionStart !== el.selectionEnd) return;
                      const at = caretFor(el.value, el.selectionStart);
                      if (at !== el.selectionStart) el.setSelectionRange(at, at);
                    }}
                    onKeyDown={e => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); return; }
                      // Tab walks the list's lines; with none left it moves focus as usual.
                      if (e.key === "Tab" && !e.shiftKey) {
                        const at = nextField(text, e.currentTarget.selectionEnd);
                        if (at !== null) { e.preventDefault(); e.currentTarget.setSelectionRange(at, at); }
                      }
                    }} />
                  <div className="pp-paper-foot">
                    {/* Nothing else in the bar (3.12.: "Es braucht keinerlei weitere Info links"),
                        only the count once a prompt nears the limit. */}
                    <span className="pp-keys">{text.length > MAX * 0.8 ? `${text.length.toLocaleString()} / ${MAX.toLocaleString()}` : ""}</span>
                    <button type="button" className="pp-run" disabled={!ready} onClick={() => run()}
                      aria-keyshortcuts="Control+Enter Meta+Enter" data-tooltip={tr("Ctrl + Enter to run")}>
                      {phase === "choosing"
                        ? <><span className="spinner" aria-hidden="true" />{tr("Running…")}</>
                        : <>{tr("Run")}<IconArrow size={15} /></>}
                    </button>
                  </div>
                </div>

                <div className="pp-side" role="group" aria-label={tr("Help with your prompt")} data-tour="prompt-help">
                  <button type="button" className="pp-side-btn" aria-pressed={page === "library"}
                    onClick={() => openPage("library")}>
                    <span className="pp-side-ic" aria-hidden="true"><IconList size={17} /></span>
                    <span className="pp-side-t"><b>{tr("Prompt Library")}</b><small>{tr("Lists to fill in")}</small></span>
                  </button>
                  <button type="button" className="pp-side-btn" aria-pressed={page === "glossary"}
                    onClick={() => openPage("glossary")}>
                    <span className="pp-side-ic" aria-hidden="true"><IconSearch size={17} /></span>
                    <span className="pp-side-t"><b>{tr("Consulting Methods")}</b><small>{tr("What each one does")}</small></span>
                  </button>
                  {/* The quick questions took the Assistant's place (3.12.). */}
                  <button type="button" className="pp-side-btn" disabled={phase !== "write"}
                    onClick={() => { setPage("home"); setPane("left"); setQuick(true); }}>
                    <span className="pp-side-ic" aria-hidden="true"><IconSpark size={17} /></span>
                    <span className="pp-side-t">
                      <b>{tr("Not sure what to write?")}</b>
                      <small>{tr("{n} quick questions", { n: String(QUICK_QUESTIONS.length) })}</small>
                    </span>
                  </button>
                </div>
              </div>
              {error && phase === "write" && <ErrorLine text={error} />}
            </div>
          ) : plan && (
            <Generated plan={plan} starting={phase === "starting"} onStart={start}
              onMissing={() => setPane("right")} />
          )}
        </section>
      </div>

      <div className="seam is-static" aria-hidden="true"><span className="seam-rail" /></div>

      {/* data-view stays "methods": the workspace hides the right panel under
          "coach" because there the Assistant is a panel of its own. */}
      <div className="slot coach-slot split" data-role="coach" data-view="methods" style={{ flexGrow: 1 }}>
        <section className="panel methods-panel cp" aria-label={pageTitle ?? tr("Your consultant")}>
          {/* No headings until there is something to name (3.12.: "Am Anfang keine Überschriften"). */}
          <header className="sw-head cp-head">
            <button type="button" className="cp-to-left" onClick={() => setPane("left")}>
              <IconBack size={13} />{left === "pad" ? tr("Prompt Pad") : tr("Consultant")}
            </button>
            {pageTitle && <>
              <h2 className="cp-head-t">{pageTitle}</h2>
              <button type="button" className="cp-close" onClick={closePage} aria-label={tr("Close")}><IconX size={14} /></button>
            </>}
          </header>
          <div className="cp-body" key={`${page}-${phase === "starting" ? "chosen" : phase}`}>
            {page === "library" ? <Library onList={pickList} onExample={pickExample} />
              : page === "glossary" ? <MethodGlossary />
                : phase === "choosing" ? <Choosing />
                  : plan && (phase === "chosen" || phase === "starting")
                    ? <Generation prompt={prompt} draft={draft} starting={phase === "starting"} error={error} quota={quota} onStart={start} onEdit={editPrompt} />
                    : <p className="cp-quiet">{tr("Your personal consultant is chosen after your first prompt.")}</p>}
          </div>
        </section>
      </div>
      {limit && (
        <ArchiveChoiceDialog agents={agents} need={limit.need} max={limit.max} planLabel={limit.label}
          onConfirm={ids => void activate(ids)} onCancel={() => setLimit(null)} />
      )}
    </main>
  );
}

function ErrorLine({ text, upgrade }: { text: string; upgrade?: boolean }) {
  return (
    <div className="inline-error pp-error" role="alert">
      <IconAlert size={14} /><p className="ie-detail">{text}</p>
      {upgrade && <UpgradeButton className="btn btn-hero btn-sm pp-upgrade" />}
    </div>
  );
}

/**
 * The Consultant tab after Run (3.12., Schritt 4): the one consultant the app
 * generated and the methods it brings — a card, a short list, nothing to
 * choose. Start sits on the right, beside what is still missing; stacked on a
 * narrow screen the card carries it too.
 */
function Generated({ plan, starting, onStart, onMissing }: {
  plan: StartPlan; starting: boolean; onStart: () => void; onMissing: () => void;
}) {
  const tr = useT();
  const tpl = templateById(plan.kind);
  return (
    <div className="gen-col">
      <div className="gen-card">
        <p className="gen-lead">{tr("Your personal consultant was generated")}</p>
        <div className="gen-who">
          <span className="gen-face" aria-hidden="true">
            <AgentMascot role="consultant" size={48} level={1} enter />
          </span>
          <span className="gen-name">{tpl.type}</span>
        </div>
        <p className="gen-sub">{tr("It will support you with these consulting methods:")}</p>
        <ol className="gen-methods">
          {plan.methods.map((m, i) => <li key={m} style={{ "--i": i } as React.CSSProperties}>{m}</li>)}
        </ol>
        <div className="gen-narrow">
          <button type="button" className="back-link" onClick={onMissing}>{tr("What is still missing?")}</button>
          <button type="button" className="cs-start" disabled={starting} onClick={onStart}>
            {starting ? <span className="spinner" aria-hidden="true" /> : <>{tr("Start")}<IconArrow size={16} /></>}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The right side after Run (3.12., Schritt 4; methods since 2026-12-04, Ana):
 * the consulting methods as the prompt already fills them — each with how much
 * of it could be generated and what is still missing — the total, and Start.
 * While the draft is being written the list waits; if it cannot be written,
 * the five things the Prompt Pad has always read (lib/command-signals.ts)
 * stand in, so nothing is guessed either way.
 */
function Generation({ prompt, draft, starting, error, quota, onStart, onEdit }: {
  prompt: string; draft: DraftState | null; starting: boolean; error: string | null; quota: boolean; onStart: () => void; onEdit: () => void;
}) {
  const tr = useT();
  const found = useMemo(() => signalsOf(prompt), [prompt]);
  const label: Record<SignalId, string> = {
    goal: tr("Goal"), people: tr("Who is involved"), timeline: tr("Timeline"),
    today: tr("How it works today"), scale: tr("Size and numbers"),
  };
  const missing = SIGNALS.filter(id => !found[id]);
  // Sections show as they are written, the rest wait.
  const drafted = draft && draft.status !== "failed" && draft.drafts.length > 0 ? draft.drafts : null;
  const waiting = draft?.status === "pending" && !drafted;
  const pct = drafted ? draftCoverage(drafted) : Math.round(((SIGNALS.length - missing.length) / SIGNALS.length) * 100);
  return (
    <div className="cp-gen">
      <h2 className="cp-gen-t">{waiting ? tr("Generating your consulting methods…") : tr("Your consulting methods")}</h2>
      <div className={`cp-gen-bar${waiting ? " is-wait" : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={waiting ? undefined : pct} aria-label={tr("How much your prompt already covers")}>
        <span style={{ width: `${waiting ? 30 : pct}%` }} />
      </div>
      {!waiting && <p className="cp-gen-pct">{tr("{n}% achieved with your prompt", { n: String(pct) })}</p>}

      {waiting ? (
        <ul className="cp-gen-list" aria-hidden="true">
          {[0, 1, 2, 3, 4].map(i => <li key={i} className="is-wait" style={{ "--i": i } as React.CSSProperties}><span /><span /></li>)}
        </ul>
      ) : drafted ? (
        <ul className="cp-gen-list">
          {drafted.map((m, i) => {
            const p = draftPct(m);
            return (
              <li key={m.label} style={{ "--i": i } as React.CSSProperties}>
                <span className="cp-gen-m">
                  <b>{m.heading ?? m.label}</b>
                  <span className="cp-gen-mp" aria-label={tr("{n}% generated", { n: p })}><span className="pct-bar" aria-hidden="true"><i style={{ width: `${p}%` }} /></span>{p}%</span>
                </span>
                {m.missing && <span className="cp-gen-mm">{tr("Still missing")}: {m.missing}</span>}
              </li>
            );
          })}
        </ul>
      ) : missing.length > 0 ? (
        <>
          <p className="cp-gen-l">{tr("This information is still missing:")}</p>
          <ul className="cp-gen-miss">{missing.map(id => <li key={id}>{label[id]}</li>)}</ul>
        </>
      ) : null}

      <p className="cp-gen-s">
        {pct >= 100 ? tr("Everything a consultant asks first is there.")
          : tr("Edit your prompt, or press Start: you see the whole draft beside the chat and refine each method with your consultant.")}
      </p>
      {error && <ErrorLine text={error} upgrade={quota} />}
      <div className="cp-gen-actions">
        <button type="button" className="back-link" onClick={onEdit}><IconBack size={13} />{tr("Edit your prompt")}</button>
        <button type="button" className="cs-start" disabled={starting} onClick={onStart} data-tour="start">
          {starting ? <span className="spinner" aria-hidden="true" /> : <>{tr("Start")}<IconArrow size={16} /></>}
        </button>
      </div>
    </div>
  );
}

function Choosing() {
  const tr = useT();
  return (
    <div className="cp-wait" role="status">
      <AgentMascot role="consultant" size={48} state="thinking" />
      <p className="cp-quiet">{tr("Choosing your consultant…")}</p>
    </div>
  );
}

/** Prompt Library: lists to fill in, and examples of a good first prompt. */
function Library({ onList, onExample }: { onList: (t: PromptTemplate) => void; onExample: (x: SuccessExample) => void }) {
  const tr = useT();
  return (
    <div className="cp-page">
      <p className="cp-sub">{tr("Pick the list closest to your project. It goes into the Prompt Pad: click a line and type.")}</p>
      <ul className="cp-lib">
        {PROMPT_TEMPLATES.map(t => (
          <li key={t.id}>
            <button type="button" className="cp-lib-card" onClick={() => onList(t)}>
              <span className="cp-lib-t">{tr(t.title)}</span>
              <span className="cp-lib-b">{tr(t.blurb)}</span>
              <span className="cp-lib-items">{t.items.map(i => <span key={i}>{tr(i)}</span>)}</span>
            </button>
          </li>
        ))}
      </ul>
      <h3 className="cp-h3">{tr("Examples")}</h3>
      <p className="cp-sub">{tr("A good first prompt, the consultant it leads to, and its first methods.")}</p>
      <ul className="cp-ex">
        {SUCCESS_EXAMPLES.map(x => {
          const tpl = templateById(x.kind);
          return (
            <li key={x.id} className="cp-ex-card">
              <span className="cp-ex-t">{tr(x.title)}</span>
              <p className="cp-ex-q">{tr(x.prompt)}</p>
              <dl className="cp-ex-meta">
                <div><dt>{tr("Consultant")}</dt><dd>{tpl.type}</dd></div>
                <div><dt>{tr("Methods")}</dt><dd>{tpl.primary.slice(0, 3).join(" · ")}</dd></div>
                <div><dt>{tr("Result")}</dt><dd>{tr(x.result)}</dd></div>
              </dl>
              <button type="button" className="cp-ex-use" onClick={() => onExample(x)}>
                {tr("Use this prompt")}<IconArrow size={13} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Consulting Methods: every method the app has, to read — which ones a project gets is decided after Run. */
function MethodGlossary() {
  const tr = useT();
  const [q, setQ] = useState("");
  const names = useMemo(() => {
    const set = new Set<string>();
    for (const t of TYPE_CATALOG.consultant) for (const m of [...t.primary, ...t.secondary]) set.add(m);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, []);
  const needle = q.trim().toLowerCase();
  const shown = needle ? names.filter(n => n.toLowerCase().includes(needle) || methodBlurb(n).toLowerCase().includes(needle)) : names;
  return (
    <div className="cp-page">
      <p className="cp-sub">{tr("The methods your consultant works with. Which ones your project gets is decided after Run.")}</p>
      <label className="cp-search">
        <IconSearch size={14} />
        <input type="search" value={q} onChange={e => setQ(e.target.value)}
          placeholder={tr("Search {n} methods", { n: String(names.length) })} aria-label={tr("Search the methods")} />
      </label>
      {shown.length > 0
        ? <dl className="cp-gloss">{shown.map(n => <div key={n}><dt>{n}</dt><dd>{methodBlurb(n)}</dd></div>)}</dl>
        : <p className="cp-sub">{tr("No method matches.")}</p>}
    </div>
  );
}

/** The prompt being written, kept in this browser. Never throws: blocked storage just keeps nothing. */
const PROMPT_KEY = "agxp.command-draft";
function readPrompt(): string {
  try { return window.localStorage.getItem(PROMPT_KEY) ?? ""; } catch { return ""; }
}
function keepPrompt(text: string): void {
  try {
    if (text.trim()) window.localStorage.setItem(PROMPT_KEY, text.slice(0, MAX));
    else window.localStorage.removeItem(PROMPT_KEY);
  } catch { /* storage blocked: nothing kept */ }
}

/**
 * Quick start, one question at a time (Tudor, 2026-12-02: "like Duolingo").
 * The consultant asks in its bubble, a tap answers and moves on by itself,
 * the bar on top fills; your own words work too. At the end the prompt is
 * written from the answers and Run goes at once — about twenty seconds
 * instead of an interview (Patryk: very fast, very good).
 */
function QuickStart({ onDone, onCancel, onProgress }: { onDone: (prompt: string) => void; onCancel: () => void; onProgress?: (prompt: string) => void }) {
  const tr = useT();
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<QuickAnswers>({});
  const [own, setOwn] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const ownRef = useRef<HTMLInputElement>(null);
  const q = QUICK_QUESTIONS[step];
  const last = step === QUICK_QUESTIONS.length - 1;
  const done = step >= QUICK_QUESTIONS.length;

  // The typed question takes the keyboard at once; the others answer to 1-5,
  // like the app this borrows from — unless you are typing your own words.
  useEffect(() => { if (q?.typed) ownRef.current?.focus(); }, [q]);
  const tapRef = useRef<(c: string) => void>(() => {});
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!q || q.typed || (e.target as HTMLElement | null)?.tagName === "INPUT") return;
      const n = Number(e.key);
      if (n >= 1 && n <= q.choices.length) tapRef.current(tr(q.choices[n - 1]));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q, tr]);

  function next(answer: string | null) {
    const value = answer?.trim() || "";
    const all = { ...answers, ...(q && value ? { [q.id]: value } : {}) };
    setAnswers(all);
    setOwn("");
    setPicked(null);
    setStep(s => s + 1);
  }
  /** A tap: the choice lights up for a moment, then the next question comes. */
  function tap(choice: string) {
    if (picked) return;
    setPicked(choice);
    window.setTimeout(() => next(choice), 260);
  }

  useEffect(() => { tapRef.current = tap; });
  const prompt = composeQuick(answers, tr);
  // The Cockpit reads along, answer by answer.
  useEffect(() => { onProgress?.(prompt); }, [prompt, onProgress]);
  const count = Math.min(step, QUICK_QUESTIONS.length);
  return (
    <div className="qs">
      <div className="qs-top">
        <button type="button" className="qs-x" onClick={onCancel} aria-label={tr("Close the quick questions")}><IconX size={15} /></button>
        <div className="qs-bar" role="progressbar" aria-valuemin={0} aria-valuemax={QUICK_QUESTIONS.length} aria-valuenow={count}>
          <span style={{ width: `${(count / QUICK_QUESTIONS.length) * 100}%` }} />
        </div>
        <span className="qs-n">{tr("{n} of {total}", { n: String(Math.min(step + 1, QUICK_QUESTIONS.length)), total: String(QUICK_QUESTIONS.length) })}</span>
      </div>

      {!done ? (
        <div className="qs-body" key={q.id}>
          <div className="qs-ask">
            <AgentMascot role="consultant" size={64} attentive />
            <p className="qs-bubble">{tr(q.ask)}</p>
          </div>

          <div className={`qs-choices${q.typed ? " is-examples" : ""}`}>
            {q.choices.map((c, i) => (
              <button key={c} type="button" className="qs-choice" data-picked={picked === tr(c) || undefined}
                onClick={() => q.typed ? setOwn(tr(c)) : tap(tr(c))}>
                {!q.typed && <kbd aria-hidden="true">{i + 1}</kbd>}{tr(c)}
              </button>
            ))}
          </div>

          <form className="qs-own" onSubmit={e => { e.preventDefault(); if (own.trim()) next(own); }}>
            <input ref={ownRef} value={own} onChange={e => setOwn(e.target.value)} maxLength={300}
              placeholder={q.typed ? tr("Type it here…") : tr("Or in your own words…")} aria-label={tr(q.ask)} />
            <div className="qs-actions">
              {step > 0 && (
                <button type="button" className="qs-back" onClick={() => { setStep(s => s - 1); setOwn(""); setPicked(null); }}>
                  <IconBack size={13} />{tr("Back")}
                </button>
              )}
              {!q.typed && <button type="button" className="qs-skip" onClick={() => next(null)}>{tr("Skip")}</button>}
              <button type="submit" className="qs-next" disabled={q.typed ? !own.trim() : !own.trim()}>
                {last ? tr("Finish") : tr("Continue")}<IconArrow size={14} />
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="qs-body qs-done">
          <div className="qs-ask">
            <AgentMascot role="consultant" size={64} mood="pleased" />
            <p className="qs-bubble">{tr("Got it. That is all I need to choose your consultant and draft every method.")}</p>
          </div>
          <pre className="qs-prompt">{prompt}</pre>
          <div className="qs-actions">
            <button type="button" className="qs-back" onClick={() => setStep(QUICK_QUESTIONS.length - 1)}>
              <IconBack size={13} />{tr("Back")}
            </button>
            <button type="button" className="qs-go" disabled={!prompt} onClick={() => onDone(prompt)}>
              {tr("Find my consultant")}<IconArrow size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
