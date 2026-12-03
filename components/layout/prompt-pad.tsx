"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Agent } from "@/lib/agents";
import { holdsSlot, kindFor, typesFor, TYPE_CATALOG } from "@/lib/agent-types";
import { experienceFor, LEVELS } from "@/lib/agent-level";
import { useMascotLevels } from "@/lib/mascot-level";
import { useEntitlement } from "@/lib/entitlement";
import { methodBlurb, methodLabel } from "@/lib/method-labels";
import { deliverableFor } from "@/lib/deliverables";
import { PROMPT_TEMPLATES, templateText, caretFor, nextField, firstEmptyField, cleanPrompt, type PromptTemplate } from "@/lib/prompt-templates";
import { SUCCESS_EXAMPLES, type SuccessExample } from "@/lib/success-examples";
import { signalsOf, nextMissing, SIGNALS, type SignalId } from "@/lib/command-signals";
import { QUICK_QUESTIONS, composeQuick, type QuickAnswers } from "@/lib/quick-start";
import { requestStartPlan, requestMethodDraft, existingFor, templateById, StartError } from "@/lib/start-flow";
import type { DraftState } from "@/lib/method-draft";
import type { StartPlan } from "@/lib/start-plan";
import { describeDbError } from "@/lib/db-error";
import { useT } from "@/lib/language";
import { AgentMascot } from "@/components/layout/agent-mascot";
import { ConfirmDialog } from "@/components/layout/confirm-dialog";
import { IconAlert, IconArrow, IconBack, IconCheck, IconList, IconSearch, IconSpark, IconUsers, IconX } from "@/components/layout/agxp-icons";

/** What the screen needs to put the team into the project. */
export interface Activation { prompt: string; plan: StartPlan; reuse: Agent | null }

/** The Cockpit's three views (Mural: "Methods | Consultant | Assistent"). */
type View = "methods" | "consultant" | "assistant";
/** What the Methods view shows before there is a project: its own state, or a page a Prompt Pad button opened. */
type Page = "home" | "library" | "glossary";
/** Writing → the consultant being chosen → the consultant shown, waiting for Start → the project opening. */
type Phase = "write" | "choosing" | "chosen" | "starting";

const MAX = 6000;

/**
 * The start screen, on the Mural of 19.11. and Patryk's sketch of 27.11.
 *
 * Left, "Prompt Pad | Consultant". The Prompt Pad is one big empty field with
 * its three buttons beside it — Prompt Library, Consulting Methods, Activate
 * Assistant to support you — and Run. After Run the Consultant tab leads: the
 * consultant that was chosen ("There is no consultant yet" / "We recommend
 * this consultant" / "…a new consultant with a different toolset"), the list
 * of consulting methods generated for it, and Start.
 *
 * Right, the Cockpit, with "Methods | Consultant | Assistant" like a browser.
 * Until the first prompt it says that the consultant is chosen from it; while
 * the consultant is shown, the first draft of every method is written in the
 * background and appears here at once (Mural: "In the meantime!!!").
 */
export function StartWorkspace({ agents, onActivate, onDraft, draft }: {
  agents: Agent[];
  /** Puts the team into the project and opens the chat. Throws on failure. */
  onActivate: (a: Activation) => Promise<void>;
  /** The first method draft, written in the background once the consultant is chosen. */
  onDraft?: (draft: DraftState | null) => void;
  /** That draft, as the screen holds it — shown in the Cockpit before Start. */
  draft?: DraftState | null;
}) {
  const tr = useT();
  const { plan: account } = useEntitlement();
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("write");
  const [plan, setPlan] = useState<StartPlan | null>(null);
  const [reuseId, setReuseId] = useState<string | null>(null);
  /** "Customize my selection": the type and methods the person chose by hand, after saying they know what they do. */
  const [custom, setCustom] = useState<{ kind: string; methods: Set<string> } | null>(null);
  /** The quick questions, one at a time, instead of the field. */
  const [quick, setQuick] = useState(false);
  /** What the quick questions have made so far, for the Cockpit to read along. */
  const [quickDraft, setQuickDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState<"pad" | "consultant">("pad");
  const [view, setView] = useState<View>("methods");
  const [page, setPage] = useState<Page>("home");
  /** Below ~1000px only one side is drawn: which one. */
  const [pane, setPane] = useState<"left" | "cockpit">("left");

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
  }, [text, pane, left]);

  /** A Prompt Pad button opens its page in the Cockpit; pressed again, it goes back. */
  function openPage(p: Page) {
    const same = view === "methods" && page === p;
    setView("methods");
    setPage(same ? "home" : p);
    setPane(same ? "left" : "cockpit");
  }
  function openAssistant() {
    const same = view === "assistant";
    setView(same ? "methods" : "assistant");
    setPane(same ? "left" : "cockpit");
  }

  /** Writes into the field: below what is there, or alone when it is empty. */
  function write(block: string, caretInBlock: number) {
    const head = text.trimEnd();
    caretAt.current = (head ? head.length + 2 : 0) + caretInBlock;
    setText(head ? `${head}\n\n${block}` : block);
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
    onDraft?.({ kind, status: "pending", drafts: [] });
    requestMethodDraft(p, kind)
      .then(drafts => { if (run === draftRun.current) onDraft?.({ kind, status: "ready", drafts }); })
      .catch(() => { if (run === draftRun.current) onDraft?.({ kind, status: "failed", drafts: [] }); });
  }

  /** Run: the consultant is chosen and shown; the methods are drafted meanwhile. `given` is a prompt the quick questions wrote. */
  async function run(given?: string) {
    const p = given !== undefined ? cleanPrompt(given) : prompt;
    if (!p || p.length > MAX || phase !== "write") return;
    setError(null);
    setPlan(null);
    setCustom(null);
    setPhase("choosing");
    setView("methods");
    setPage("home");
    draftRun.current++;
    onDraft?.(null);
    try {
      const chosen = await requestStartPlan(p);
      setPlan(chosen);
      // A consultant of this type that the user already has is recommended first.
      setReuseId(existingFor(chosen.kind, agents)[0]?.id ?? null);
      beginDraft(p, chosen.kind);
      setPhase("chosen");
      setLeft("consultant");
      setPane("left");
    } catch (e) {
      setError(e instanceof StartError ? tr(e.message) : describeDbError(e, "Choosing a consultant"));
      setPhase("write");
    }
  }

  // The consultant that will work on the project — one the user already has
  // (of the chosen type, or any of the team when the plan is full), or a new
  // one — and the type whose methods it brings.
  const reuse = agents.find(a => a.id === reuseId) ?? null;
  const kind = custom?.kind ?? (reuse ? kindFor(reuse) : plan?.kind ?? null);

  /** A different consultant or type was picked: its methods are drafted instead. */
  function pickConsultant(id: string | null) {
    setReuseId(id);
    const a = agents.find(x => x.id === id);
    const k = custom?.kind ?? (a ? kindFor(a) : plan?.kind);
    if (k && k !== kind) beginDraft(prompt, k);
  }
  function pickType(k: string) {
    const have = existingFor(k, agents)[0] ?? null;
    setCustom({ kind: k, methods: new Set(templateById(k).primary) });
    setReuseId(have?.id ?? null);
    if (k !== kind) beginDraft(prompt, k);
  }

  /** Start: the team goes into the project, the prompt becomes the first message. */
  async function start() {
    if (!plan || !kind || phase !== "chosen") return;
    setError(null);
    setPhase("starting");
    // Methods chosen by hand go into the first message, so the consultant works on those.
    const picked = custom ? [...custom.methods] : [];
    const opening = picked.length ? `${prompt}\n\n${tr("Methods I want to work on")}: ${picked.join(", ")}` : prompt;
    try {
      await onActivate({ prompt: opening, plan: { ...plan, kind }, reuse });
      keepPrompt("");
    } catch (e) {
      setError(e instanceof StartError ? tr(e.message) : describeDbError(e, "Starting the consultant"));
      setPhase("chosen");
    }
  }

  /** Back to the Prompt Pad to change the prompt: the choice is made again on the next Run. */
  function editPrompt() {
    draftRun.current++;
    onDraft?.(null);
    setPlan(null);
    setCustom(null);
    setPhase("write");
    setLeft("pad");
    setView("methods");
  }

  const canNew = kind ? canCreate(kind, agents, account.agentsPerType, account.maxAgents) : false;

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
            <QuickStart onCancel={() => { setQuick(false); setQuickDraft(""); }} onProgress={setQuickDraft}
              onDone={p => { setQuick(false); setQuickDraft(""); setText(p); void run(p); }} />
          ) : left === "pad" ? (
            <div className="pp-col">
              <div className="pp-intro">
                <label htmlFor="pp-area" className="pp-ask">{tr("Where do you need advice?")}</label>
                <p className="pp-hint">{tr("A few sentences are enough. Your consultant and its methods are chosen from them.")}</p>
              </div>
              <div className="pp-work">
                <div className="pp-paper" data-busy={phase === "choosing" || undefined}>
                  <textarea id="pp-area" ref={areaRef} className="pp-area" value={text} maxLength={MAX}
                    readOnly={phase === "choosing" || phase === "starting"} spellCheck autoFocus
                    placeholder={tr("For example: We are a bakery with 12 shops. Orders are still taken by phone and on paper. By March we want online ordering that our staff can run themselves.")}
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
                    {/* Left of Run, one thing at a time: the fast way in while
                        the field is empty, then what the consultant can already
                        read from it — five dots that fill as you write. */}
                    {!text && phase === "write" ? (
                      <button type="button" className="pp-quick-btn" onClick={() => setQuick(true)}>
                        <span className="pp-quick-ic" aria-hidden="true"><IconSpark size={15} /></span>
                        <span className="pp-quick-t">
                          <b>{tr("Not sure what to write?")}</b>
                          <small>{tr("Answer {n} quick questions · about 20 seconds", { n: String(QUICK_QUESTIONS.length) })}</small>
                        </span>
                      </button>
                    ) : text.length > MAX * 0.8 ? (
                      <span className="pp-keys">{`${text.length.toLocaleString()} / ${MAX.toLocaleString()}`}</span>
                    ) : (
                      <PadSignals prompt={prompt} />
                    )}
                    <button type="button" className="pp-run" disabled={!ready} onClick={() => run()}
                      aria-keyshortcuts="Control+Enter Meta+Enter" data-tooltip={tr("Ctrl + Enter to run")}>
                      {phase === "choosing"
                        ? <><span className="spinner" aria-hidden="true" />{tr("Running…")}</>
                        : <>{tr("Run")}<IconArrow size={15} /></>}
                    </button>
                  </div>
                </div>

                <div className="pp-side" role="group" aria-label={tr("Help with your prompt")}>
                  <button type="button" className="pp-side-btn" aria-pressed={view === "methods" && page === "library"}
                    onClick={() => openPage("library")}>
                    <span className="pp-side-ic" aria-hidden="true"><IconList size={17} /></span>
                    <span className="pp-side-t"><b>{tr("Prompt Library")}</b><small>{tr("Lists to fill in")}</small></span>
                  </button>
                  <button type="button" className="pp-side-btn" aria-pressed={view === "methods" && page === "glossary"}
                    onClick={() => openPage("glossary")}>
                    <span className="pp-side-ic" aria-hidden="true"><IconSearch size={17} /></span>
                    <span className="pp-side-t"><b>{tr("Consulting Methods")}</b><small>{tr("What each one does")}</small></span>
                  </button>
                  <button type="button" className="pp-side-btn" aria-pressed={view === "assistant"}
                    onClick={openAssistant}>
                    <span className="pp-side-ic" aria-hidden="true"><IconUsers size={17} /></span>
                    <span className="pp-side-t"><b>{tr("Activate Assistant to support you")}</b><small>{tr("Questions answered")}</small></span>
                  </button>
                </div>
              </div>
              {error && <ErrorLine text={error} />}
            </div>
          ) : plan && (
            <ConsultantStep plan={plan} kind={kind ?? plan.kind} agents={agents} reuse={reuse} onPick={pickConsultant}
              canNew={canNew} custom={custom} onType={pickType}
              onToggle={m => setCustom(c => {
                if (!c) return c;
                const next = new Set(c.methods);
                if (next.has(m)) next.delete(m); else next.add(m);
                return { ...c, methods: next };
              })}
              onCustomize={() => setCustom({ kind: kind ?? plan.kind, methods: new Set(kind === plan.kind ? plan.methods : templateById(kind ?? plan.kind).primary) })}
              starting={phase === "starting"} error={error}
              onStart={start} onEdit={editPrompt} />
          )}
        </section>
      </div>

      <div className="seam is-static" aria-hidden="true"><span className="seam-rail" /></div>

      {/* data-view stays "methods": the workspace hides the right panel under
          "coach" because there the Assistant is a panel of its own. Here the
          one Cockpit draws all three views. */}
      <div className="slot coach-slot split" data-role="coach" data-view="methods" style={{ flexGrow: 1 }}>
        <section className="panel methods-panel cp" aria-label={tr("Cockpit")}>
          <header className="sw-head cp-head">
            <button type="button" className="cp-to-left" onClick={() => setPane("left")}>
              <IconBack size={13} />{left === "pad" ? tr("Prompt Pad") : tr("Consultant")}
            </button>
            <span className="sw-name">{tr("Cockpit")}</span>
            <nav className="cp-nav" aria-label={tr("Cockpit")}>
              {(["methods", "consultant", "assistant"] as View[]).map(v => (
                <button key={v} type="button" className="cp-nav-btn" aria-pressed={view === v}
                  onClick={() => { setView(v); if (v === "methods") setPage("home"); }}>
                  {v === "methods" ? tr("Methods") : v === "consultant" ? tr("Consultant") : tr("Assistant")}
                </button>
              ))}
            </nav>
          </header>
          <div className="cp-body" key={`${view}-${page}`}>
            {view === "assistant" ? <AssistantHelp />
              : view === "consultant" ? <ConsultantView plan={plan} agents={agents} reuseId={reuseId} />
                : page === "library" ? <Library onList={pickList} onExample={pickExample} onClose={() => setPage("home")} />
                  : page === "glossary" ? <MethodGlossary onClose={() => setPage("home")} />
                    : <MethodsView phase={phase} prompt={quick ? quickDraft : prompt} plan={plan} kind={kind} known={reuse?.name ?? null} draft={draft ?? null} />}
          </div>
        </section>
      </div>
    </main>
  );
}

/** The Cockpit's "what your consultant can already read", folded into the field's own bar. */
function PadSignals({ prompt }: { prompt: string }) {
  const tr = useT();
  const found = useMemo(() => signalsOf(prompt), [prompt]);
  const hint: Record<SignalId, string> = {
    goal: tr("Say what you want to achieve."),
    people: tr("Say who is involved or affected."),
    timeline: tr("Say by when it should be done."),
    today: tr("Say how it works today."),
    scale: tr("Add a number: people, shops, budget."),
  };
  const count = SIGNALS.filter(id => found[id]).length;
  const missing = nextMissing(found);
  return (
    <span className={`pp-sig${missing ? "" : " is-full"}`}>
      <span className="pp-sig-dots" role="meter" aria-valuemin={0} aria-valuemax={SIGNALS.length} aria-valuenow={count}
        aria-label={tr("What your consultant can already read")}>
        {SIGNALS.map(id => <i key={id} className={found[id] ? "on" : ""} />)}
      </span>
      <span className="pp-sig-t" aria-live="polite">
        {missing ? hint[missing] : tr("Everything a consultant asks first is there. Press Run.")}
      </span>
    </span>
  );
}

function ErrorLine({ text }: { text: string }) {
  return (
    <div className="inline-error pp-error" role="alert">
      <IconAlert size={14} /><p className="ie-detail">{text}</p>
    </div>
  );
}

/**
 * The Consultant tab after Run (Mural 19.11.): who comes to this project, the
 * methods generated for it, and Start.
 *
 * - No consultant on the team yet: "There is no consultant yet".
 * - One of the chosen type on the team: it is recommended; a new one "with a
 *   different toolset" stays one click away while the plan has room.
 * - A team without that type: a new one is recommended.
 * - The plan full: no dead end — one of the consultants already on the team
 *   can take the project instead.
 * - "Customize my selection", small, behind a "Yes, I know what I'm doing":
 *   the type and the methods chosen by hand.
 */
function ConsultantStep({ plan, kind, agents, reuse, onPick, canNew, custom, onType, onToggle, onCustomize, starting, error, onStart, onEdit }: {
  plan: StartPlan; kind: string; agents: Agent[]; reuse: Agent | null; onPick: (id: string | null) => void;
  canNew: boolean; custom: { kind: string; methods: Set<string> } | null;
  onType: (kind: string) => void; onToggle: (method: string) => void; onCustomize: () => void;
  starting: boolean; error: string | null; onStart: () => void; onEdit: () => void;
}) {
  const tr = useT();
  const levels = useMascotLevels();
  const { plan: account } = useEntitlement();
  const [asking, setAsking] = useState(false);
  const tpl = templateById(kind);
  const team = agents.filter(a => a.type === "consultant" && !a.archived_at);
  const sameType = existingFor(kind, agents);
  const lvl = reuse ? (levels[reuse.id] || 1) : 1;
  // Nothing to reuse and no room to make one: offer the team instead of a Start that fails.
  const full = !reuse && !canNew;
  const lead = custom
    ? tr("Your own selection.")
    : reuse && kindFor(reuse) === plan.kind
      ? tr("We recommend this consultant. It is the best fit for your project.")
      : reuse
        ? tr("One of your consultants takes this project.")
        : team.length === 0
          ? tr("There is no consultant yet. This one is made for your project.")
          : tr("We recommend a new consultant with a different toolset for this project.");
  // The methods shown: the plan's when it is the plan's type, the type's own otherwise.
  const methods = custom
    ? [...tpl.primary, ...tpl.secondary]
    : kind === plan.kind ? plan.methods : tpl.primary;
  return (
    <div className="cs-col">
      <button type="button" className="back-link cs-back" onClick={onEdit}>
        <IconBack size={13} />{tr("Edit your prompt")}
      </button>
      <p className="cs-lead">{lead}</p>

      <div className="cs-card">
        <span className="cs-face" aria-hidden="true">
          <AgentMascot role="consultant" size={64} level={lvl} agentId={reuse?.id} enter />
        </span>
        <div className="cs-who">
          <p className="cs-name">{reuse ? reuse.name : tpl.type}</p>
          <p className="cs-role">{!reuse ? tr("Your new AI consultant") : reuse.name !== tpl.type ? tpl.type : tr("Already on your team")}</p>
        </div>
        <div className="cs-lvl">
          <span className="cs-lvl-l">{tr("Lvl {n}", { n: String(lvl) })} · {tr(experienceFor(lvl))}</span>
          <span className="cs-pips" aria-hidden="true">{LEVELS.map(n => <i key={n} className={n <= lvl ? "on" : ""} />)}</span>
        </div>
      </div>
      {!custom && kind === plan.kind && plan.reason && <p className="cs-reason">{plan.reason}</p>}

      {custom && (
        <div className="cs-types" role="group" aria-label={tr("Consultant type")}>
          {typesFor("consultant", account).map(t => (
            <button key={t.id} type="button" className="cs-pill" aria-pressed={t.id === kind} onClick={() => onType(t.id)}>{t.type}</button>
          ))}
        </div>
      )}

      <div className="cs-methods">
        <p className="cs-methods-t">
          {custom ? tr("Choose the methods you want to work on:") : tr("This is the list of consulting methods we generated for your consultant:")}
        </p>
        <ol>
          {methods.map((m, i) => (
            <li key={m} style={{ "--i": i } as React.CSSProperties} className={custom ? "is-pick" : ""}>
              {custom ? (
                <label className="cs-check">
                  <input type="checkbox" checked={custom.methods.has(m)} onChange={() => onToggle(m)} />
                  <span className="cs-box" aria-hidden="true"><IconCheck size={11} /></span>
                </label>
              ) : <span className="cs-m-n">{i + 1}</span>}
              <span className="cs-m-l">{m}</span>
              <span className="cs-m-b">{methodLabel(m)}</span>
            </li>
          ))}
        </ol>
        {!custom && (
          <button type="button" className="cs-custom" onClick={() => setAsking(true)}>{tr("Customize my selection")}</button>
        )}
      </div>

      {!custom && sameType.length > 0 && canNew && (
        <div className="cs-choice" role="group" aria-label={tr("Which consultant")}>
          <button type="button" className="cs-pill" aria-pressed={reuse !== null} onClick={() => onPick(sameType[0].id)}>
            {tr("Use {name}", { name: sameType[0].name })}
          </button>
          <button type="button" className="cs-pill" aria-pressed={reuse === null} onClick={() => onPick(null)}>
            {tr("A new consultant with a different toolset")}
          </button>
        </div>
      )}

      {full && (
        <div className="cs-full">
          <p className="cs-note">{tr("Your plan has room for {n} consultants, and all are taken. One of them can take this project:", { n: String(account.maxAgents) })}</p>
          <ul className="cs-team">
            {team.slice(0, 6).map(a => (
              <li key={a.id}>
                <button type="button" className="cs-team-btn" onClick={() => onPick(a.id)}>
                  <AgentMascot role="consultant" size={30} level={levels[a.id] || 1} agentId={a.id} />
                  <span><b>{a.name}</b><small>{a.tagline}</small></span>
                </button>
              </li>
            ))}
          </ul>
          <p className="cs-note">{tr("Or archive one in the Agent Dashboard to make room.")}</p>
        </div>
      )}
      {error && <ErrorLine text={error} />}

      <button type="button" className="cs-start" disabled={starting || full || (!!custom && custom.methods.size === 0)} onClick={onStart}>
        {starting ? <span className="spinner" aria-hidden="true" /> : <>{tr("Start")}<IconArrow size={16} /></>}
      </button>

      {asking && (
        <ConfirmDialog
          title={tr("Choose for yourself?")}
          body={tr("Your consultant picked these methods for what you wrote. If you change them, the plan may fit your project less well.")}
          confirmLabel={tr("Yes, I know what I'm doing")}
          onConfirm={() => { setAsking(false); onCustomize(); }}
          onCancel={() => setAsking(false)} />
      )}
    </div>
  );
}


/**
 * The Cockpit's Methods view before there is a project. Waiting for the first
 * prompt (and reading along while it is typed), choosing, then the methods of
 * the chosen consultant with their first draft filling in.
 */
function MethodsView({ phase, prompt, plan, kind, known, draft }: { phase: Phase; prompt: string; plan: StartPlan | null; kind: string | null; known: string | null; draft: DraftState | null }) {
  const tr = useT();
  if (plan && kind && (phase === "chosen" || phase === "starting")) {
    const stations = deliverableFor("consultant", kind).stations.slice(0, 12);
    const text = new Map((draft?.kind === kind ? draft.drafts : []).map(d => [d.label, d.text]));
    const pending = draft?.kind === kind && draft.status === "pending";
    return (
      <div className="cp-page">
        <div className="cp-hello">
          <AgentMascot role="consultant" size={44} state={pending ? "thinking" : "idle"} />
          <p className="cp-bubble">{known
            ? tr("{name} already knows you. These are its methods for this project.", { name: known })
            : tr("This is your new consultant. Over time it specializes and gets to know you.")}</p>
        </div>
        <div className="cp-list-head">
          <h2 className="cp-title">{tr("Consulting Methods")}</h2>
          <span className="cp-sub-r">{pending ? tr("Writing a first draft of every method…") : tr("{n} methods", { n: String(stations.length) })}</span>
        </div>
        <ol className="cp-methods">
          {stations.map((s, i) => (
            <li key={s.label} style={{ "--i": i } as React.CSSProperties}>
              <span className={`cp-m-node${text.has(s.label) ? " is-draft" : ""}`} aria-hidden="true" />
              <span className="cp-m-t">
                <span className="cp-m-l">{s.label}</span>
                {text.has(s.label)
                  ? <span className="cp-m-d">{text.get(s.label)}</span>
                  : pending ? <span className="cp-m-d is-wait" aria-hidden="true" />
                    : s.note && <span className="cp-m-n">{s.note}</span>}
              </span>
            </li>
          ))}
        </ol>
      </div>
    );
  }
  if (phase === "choosing") return <Choosing />;
  return <Waiting prompt={prompt} />;
}

/** Before the first prompt: the Mural's one sentence, then what the consultant can already read from what is typed. */
function Waiting({ prompt }: { prompt: string }) {
  const tr = useT();
  const found = useMemo(() => signalsOf(prompt), [prompt]);
  const label: Record<SignalId, string> = {
    goal: tr("Goal"), people: tr("Who is involved"), timeline: tr("Timeline"),
    today: tr("How it works today"), scale: tr("Size and numbers"),
  };
  const hint: Record<SignalId, string> = {
    goal: tr("Say what you want to achieve."),
    people: tr("Say who is involved or affected."),
    timeline: tr("Say by when it should be done."),
    today: tr("Say how it works today."),
    scale: tr("Add a number: people, shops, budget."),
  };
  const count = SIGNALS.filter(id => found[id]).length;
  const missing = nextMissing(found);
  return (
    <div className="cp-wait">
      <AgentMascot role="consultant" size={56} attentive={prompt.length > 0} />
      <p className="cp-wait-t">{tr("Your personal consultant is chosen after your first prompt.")}</p>
      {prompt ? (
        <div className="cp-know">
          <div className="cp-know-head">
            <span className="cp-know-t">{tr("What your consultant can already read")}</span>
            <span className="cp-know-n">{tr("{n} of {total}", { n: String(count), total: String(SIGNALS.length) })}</span>
          </div>
          <div className="cp-meter" role="meter" aria-valuemin={0} aria-valuemax={SIGNALS.length} aria-valuenow={count}
            aria-label={tr("What your consultant can already read")}>
            {SIGNALS.map(id => <span key={id} className={found[id] ? "on" : ""} />)}
          </div>
          <ul className="cp-know-list">
            {SIGNALS.map(id => (
              <li key={id} className={found[id] ? "is-on" : ""}>
                <span className="cp-know-dot" aria-hidden="true">{found[id] && <IconCheck size={11} />}</span>
                <span className="cp-know-l">{label[id]}</span>
                <span className="visually-hidden">{found[id] ? tr("mentioned") : tr("not mentioned yet")}</span>
              </li>
            ))}
          </ul>
          <p className="cp-know-next" aria-live="polite">
            {missing
              ? <><b>{hint[missing]}</b> {tr("Run works anyway; more detail means better methods and fewer questions.")}</>
              : <b>{tr("Everything a consultant asks first is there. Press Run.")}</b>}
          </p>
        </div>
      ) : (
        <>
          <p className="cp-wait-s">{tr("Write on the left what you want to achieve, or take a list from the Prompt Library.")}</p>
          <GhostMethods />
        </>
      )}
    </div>
  );
}

function Choosing() {
  const tr = useT();
  return (
    <div className="cp-wait" role="status">
      <AgentMascot role="consultant" size={56} state="thinking" />
      <p className="cp-wait-t">{tr("Choosing your consultant…")}</p>
      <p className="cp-wait-s">{tr("Reading your project and picking the methods it needs.")}</p>
    </div>
  );
}

/** The Cockpit's Consultant view: who you have, and who comes to this project once it is known. */
function ConsultantView({ plan, agents, reuseId }: { plan: StartPlan | null; agents: Agent[]; reuseId: string | null }) {
  const tr = useT();
  const levels = useMascotLevels();
  const team = agents.filter(a => a.type === "consultant" && !a.archived_at);
  const chosen = plan ? (team.find(a => a.id === reuseId) ?? null) : null;
  return (
    <div className="cp-page">
      {plan ? (
        <p className="cp-bubble cp-bubble-solo">
          {chosen
            ? tr("{name} works on this project.", { name: chosen.name })
            : tr("A new {type} works on this project.", { type: templateById(plan.kind).type })}
        </p>
      ) : (
        <p className="cp-bubble cp-bubble-solo">
          {team.length ? tr("The best of your consultants for this project is chosen after your first prompt.") : tr("There is no consultant yet. Your first prompt brings one.")}
        </p>
      )}
      {team.length > 0 && (
        <ul className="cp-team">
          {team.map(a => {
            const lvl = levels[a.id] || 1;
            return (
              <li key={a.id} className={a.id === chosen?.id ? "is-on" : ""}>
                <AgentMascot role="consultant" size={36} level={lvl} agentId={a.id} />
                <span className="cp-team-t"><b>{a.name}</b><small>{a.tagline}</small></span>
                <span className="cp-team-l">{tr("Lvl {n}", { n: String(lvl) })}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Prompt Library: lists to fill in, and examples of a good first prompt. */
function Library({ onList, onExample, onClose }: { onList: (t: PromptTemplate) => void; onExample: (x: SuccessExample) => void; onClose: () => void }) {
  const tr = useT();
  return (
    <div className="cp-page">
      <PageHead title={tr("Prompt Library")} onClose={onClose} />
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
function MethodGlossary({ onClose }: { onClose: () => void }) {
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
      <PageHead title={tr("Consulting Methods")} onClose={onClose} />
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

function PageHead({ title, onClose }: { title: string; onClose: () => void }) {
  const tr = useT();
  return (
    <div className="cp-page-head">
      <h2 className="cp-title">{title}</h2>
      <button type="button" className="cp-close" onClick={onClose} aria-label={tr("Close")}><IconX size={14} /></button>
    </div>
  );
}

/**
 * The Assistant (Mural: "a helper that can explain and support everything").
 * The questions people ask before their first prompt, answered at once — no
 * model call, so asking costs nothing and never waits.
 */
function AssistantHelp() {
  const tr = useT();
  const faq: { q: string; a: string }[] = [
    { q: tr("What should I write?"), a: tr("What you want to achieve, for whom, and by when. Three or four sentences are enough. Unsure? Open the Prompt Library, take a list and fill in its lines, or start from an example.") },
    { q: tr("What happens when I press Run?"), a: tr("We read what you wrote and choose the consultant that fits, with the methods your project needs. You see both before you press Start, and the methods are drafted meanwhile.") },
    { q: tr("What are consulting methods?"), a: tr("Proven tools consultants use, such as a stakeholder map or a risk register. Each one looks at your project from one side.") },
    { q: tr("Do I have to answer an interview?"), a: tr("No. The methods are drafted from your first prompt. If you want them sharper, your consultant asks a few questions, one at a time.") },
  ];
  const [asked, setAsked] = useState<number[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [asked]);
  return (
    <div className="cp-page cp-help">
      <div className="cp-hello">
        <AgentMascot role="coach" size={44} />
        <p className="cp-bubble">{tr("Hi, I'm your Assistant. Stuck somewhere? Pick a question.")}</p>
      </div>
      {asked.map(i => (
        <div key={i} className="cp-qa">
          <p className="cp-q">{faq[i].q}</p>
          <p className="cp-bubble">{faq[i].a}</p>
        </div>
      ))}
      <div className="cp-asks" ref={endRef}>
        {faq.map((f, i) => !asked.includes(i) && (
          <button key={i} type="button" className="cp-ask" onClick={() => setAsked(a => [...a, i])}>{f.q}</button>
        ))}
      </div>
    </div>
  );
}

/** The Cockpit before the first prompt: its list of methods, still empty, so the first look shows what this side is for (Mural: "Methods sind direkt im Cockpit sichtbar"). */
function GhostMethods() {
  const tr = useT();
  return (
    <div className="cp-ghost" aria-hidden="true">
      <div className="cp-ghost-head"><span>{tr("Consulting Methods")}</span><i /></div>
      {[62, 46, 70, 40, 54].map((w, n) => (
        <div key={n} className="cp-ghost-row" style={{ "--w": w + "%", "--i": n } as React.CSSProperties}>
          <span className="cp-ghost-dot" /><span className="cp-ghost-l"><i /><i /></span>
        </div>
      ))}
    </div>
  );
}

/** May the user make one more consultant of this type? The plan caps both the type and the whole team. */
function canCreate(kind: string, agents: Agent[], perType: number, maxAgents: number): boolean {
  const tpl = templateById(kind);
  const active = agents.filter(a => a.type === "consultant" && !a.archived_at);
  const mine = active.filter(a => holdsSlot(a) && a.tagline === tpl.sub).length;
  return mine < perType && active.length < maxAgents;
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
