"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Agent } from "@/lib/agents";
import { holdsSlot } from "@/lib/agent-types";
import { useEntitlement } from "@/lib/entitlement";
import { PROMPT_TEMPLATES, templateText, caretFor, nextField, firstEmptyField, cleanPrompt, type PromptTemplate } from "@/lib/prompt-templates";
import { SUCCESS_EXAMPLES, type SuccessExample } from "@/lib/success-examples";
import { signalsOf, nextMissing, SIGNALS, type SignalId } from "@/lib/command-signals";
import { requestStartPlan, requestMethodDraft, existingFor, templateById, StartError } from "@/lib/start-flow";
import type { DraftState } from "@/lib/method-draft";
import type { StartPlan } from "@/lib/start-plan";
import { describeDbError } from "@/lib/db-error";
import { useT } from "@/lib/language";
import { AgentMascot } from "@/components/layout/agent-mascot";
import { IconAlert, IconArrow, IconBack, IconChart, IconCheck, IconList, IconUsers, IconX } from "@/components/layout/agxp-icons";

/** What the screen needs to put the team into the project. */
export interface Activation { prompt: string; plan: StartPlan; reuse: Agent | null }

/** What the right side shows before there is a project: the invitation, or one of the three tiles' pages. */
type Page = "home" | "prompts" | "support" | "examples";
/** Where the start is: writing, then the consultant being chosen, then the project being opened. */
type Phase = "write" | "choosing" | "starting";

const MAX = 6000;

/**
 * The start screen, after Patryk's mockup "XoXoCom Strategy Hub" (2026-12-02),
 * on Ana's Prompt Pad (2026-11-20) and the meeting of 2026-11-27.
 *
 * Left, the Command Pad: one black box to type into, and under it three tiles —
 * Command Prompts (lists to fill in), Consultant Support (help when stuck) and
 * Success Examples (what a good command leads to). Run sits in the box's corner
 * (meeting 2026-11-27: "Run, ne?").
 *
 * Right, the AI Project Architekt: "Use the Command Box to generate Plan" until
 * the first command; each tile opens its page there, so the box keeps its place
 * and what is typed stays in view; after Run it shows the consultant being
 * chosen, and then the project opens with every method drafted.
 */
export function StartWorkspace({ agents, onActivate, onDraft }: {
  agents: Agent[];
  /** Puts the team into the project and opens the chat. Throws on failure. */
  onActivate: (a: Activation) => Promise<void>;
  /** The first method draft, written in the background once the consultant is chosen. */
  onDraft?: (draft: DraftState | null) => void;
}) {
  const tr = useT();
  const { plan: account } = useEntitlement();
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("write");
  const [plan, setPlan] = useState<StartPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState<Page>("home");
  /** Below ~1000px only one side is drawn: which one. */
  const [pane, setPane] = useState<"pad" | "architekt">("pad");

  const areaRef = useRef<HTMLTextAreaElement>(null);
  const prompt = cleanPrompt(text);
  const busy = phase !== "write";
  const ready = prompt.length > 0 && text.length <= MAX && !busy;
  // Where the caret goes after a list, an example or a restored command is written in.
  const caretAt = useRef<number | null>(null);

  // What was typed survives a reload or a wander to History and back: kept in
  // this browser for this account (lib/user-scope.ts drops it on sign-out),
  // read after mount so the server render stays the same, gone once Run opened the project.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const kept = readCommand();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (kept) { caretAt.current = kept.length; setText(kept); }
  }, []);
  useEffect(() => {
    if (!restored.current) return;
    const t = window.setTimeout(() => keepCommand(text), 400);
    return () => window.clearTimeout(t);
  }, [text]);

  useEffect(() => {
    const el = areaRef.current;
    if (caretAt.current === null || !el) return;
    const at = caretAt.current;
    caretAt.current = null;
    el.focus();
    el.setSelectionRange(at, at);
  }, [text, pane]);

  /** A tile's page on the right; the same tile again goes back. */
  function openPage(p: Page) {
    setPage(cur => (cur === p ? "home" : p));
    setPane("architekt");
  }
  const closePage = () => { setPage("home"); setPane("pad"); };

  /** Writes into the box: below what is there, or alone when it is empty. */
  function write(block: string, caretInBlock: number) {
    const head = text.trimEnd();
    caretAt.current = (head ? head.length + 2 : 0) + caretInBlock;
    setText(head ? `${head}\n\n${block}` : block);
    setPage("home");
    setPane("pad");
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

  async function run() {
    if (!ready) return;
    setError(null);
    setPlan(null);
    setPhase("choosing");
    setPage("home");
    draftRun.current++;
    onDraft?.(null);
    try {
      const chosen = await requestStartPlan(prompt);
      setPlan(chosen);
      // A consultant of this type that the user already has is the one that comes.
      const reuse = existingFor(chosen.kind, agents)[0] ?? null;
      if (!reuse && !canCreate(chosen.kind, agents, account.agentsPerType, account.maxAgents)) {
        setError(tr("Your plan has no room for another consultant of this type. Archive one in the Agent Dashboard."));
        setPhase("write");
        return;
      }
      beginDraft(prompt, chosen.kind);
      setPhase("starting");
      await onActivate({ prompt, plan: chosen, reuse });
      keepCommand("");
    } catch (e) {
      draftRun.current++;
      onDraft?.(null);
      setError(e instanceof StartError ? tr(e.message) : describeDbError(e, "Starting the consultant"));
      setPhase("write");
    }
  }

  const tiles: { id: Page; label: string; icon: React.ReactNode }[] = [
    { id: "prompts", label: tr("Command Prompts"), icon: <IconList size={18} /> },
    { id: "support", label: tr("Consultant Support"), icon: <IconUsers size={18} /> },
    { id: "examples", label: tr("Success Examples"), icon: <IconChart size={18} /> },
  ];
  const pageTitle: Record<Page, string> = {
    home: tr("AI Project Architekt"),
    prompts: tr("Command Prompts"),
    support: tr("Consultant Support"),
    examples: tr("Success Examples"),
  };

  return (
    <main id="main-content" tabIndex={-1} className="workspace start-ws"
      data-active={pane === "pad" ? "consultant" : "coach"} data-coach="split">
      {/* The mockup's headline, over both panels: the product and its promise. */}
      <header className="sw-hero">
        <h1 className="sw-hero-t">{tr("AI Project Architekt")}</h1>
        <p className="sw-hero-s">
          <span>{tr("Achieve any Software Goal")}</span>
          <span className="sw-hero-dot" aria-hidden="true" />
          <span>{tr("Optimize your Project to max")}</span>
        </p>
      </header>

      <div className="slot" data-role="consultant" style={{ flexGrow: 1 }}>
        <section className="panel pp" aria-labelledby="pp-title">
          <header className="sw-head">
            <h2 id="pp-title" className="sw-title">{tr("Command Pad")}</h2>
          </header>
          <div className="pp-col">
            <div className="pp-box" data-busy={busy || undefined}>
              <textarea id="pp-area" ref={areaRef} className="pp-area" value={text} maxLength={MAX}
                readOnly={busy} spellCheck autoFocus
                aria-labelledby="pp-title" placeholder={tr("Type commands")}
                data-empty={!text || undefined}
                onChange={e => setText(e.target.value)}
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
              {/* "Type commands" with a caret that waits, where the mockup has it.
                  Drawn over the field (the real placeholder stays for screen
                  readers, hidden by CSS); gone at the first key. */}
              {!text && (
                <span className="pp-ghost" aria-hidden="true">
                  {tr("Type commands")}<span className="pp-caret" />
                </span>
              )}
              <div className="pp-box-foot">
                <span className="pp-keys">
                  {text.length > MAX * 0.8
                    ? `${text.length.toLocaleString()} / ${MAX.toLocaleString()}`
                    : tr("Ctrl + Enter to run")}
                </span>
                <button type="button" className="pp-run" disabled={!ready} onClick={run}
                  aria-keyshortcuts="Control+Enter Meta+Enter">
                  {busy ? <><span className="spinner" aria-hidden="true" />{tr("Running…")}</> : <>{tr("Run")}<IconArrow size={15} /></>}
                </button>
              </div>
            </div>

            <div className="pp-tiles" role="group" aria-label={tr("Help with your command")}>
              {tiles.map(t => (
                <button key={t.id} type="button" className="pp-tile" aria-pressed={page === t.id}
                  onClick={() => openPage(t.id)}>
                  <span className="pp-tile-ic" aria-hidden="true">{t.icon}</span>
                  <span className="pp-tile-l">{t.label}</span>
                </button>
              ))}
            </div>

            {error && (
              <div className="inline-error pp-error" role="alert">
                <IconAlert size={14} /><p className="ie-detail">{error}</p>
              </div>
            )}
          </div>
        </section>
      </div>

      <div className="seam is-static" aria-hidden="true"><span className="seam-rail" /></div>

      {/* data-view stays "methods": the workspace hides the right panel under
          "coach" because there the Assistant is a panel of its own. */}
      <div className="slot coach-slot split" data-role="coach" data-view="methods" style={{ flexGrow: 1.25 }}>
        <section className="panel methods-panel cp" aria-labelledby="cp-title">
          <header className="sw-head">
            <button type="button" className="cp-to-pad" onClick={closePage}>
              <IconBack size={13} />{tr("Command Pad")}
            </button>
            <h2 id="cp-title" className="sw-title">{pageTitle[page]}</h2>
            {page !== "home" && (
              <button type="button" className="cp-close" onClick={closePage} aria-label={tr("Close")}>
                <IconX size={14} />
              </button>
            )}
          </header>
          <div className="cp-body">
            {page === "prompts" ? <CommandPrompts onUse={pickList} />
              : page === "support" ? <ConsultantSupport />
                : page === "examples" ? <Examples onUse={pickExample} />
                  : phase === "write" ? <Invitation command={prompt} /> : <Progress plan={plan} />}
          </div>
        </section>
      </div>
    </main>
  );
}

/**
 * The grey screen of the mockup. Empty, its one sentence; once something is
 * typed, what the Architekt can already read from it — live, on every key —
 * and the one thing worth adding next. A nudge, never a gate: Run works with anything.
 */
function Invitation({ command }: { command: string }) {
  const tr = useT();
  const found = useMemo(() => signalsOf(command), [command]);
  const label: Record<SignalId, string> = {
    goal: tr("Goal"),
    people: tr("Who is involved"),
    timeline: tr("Timeline"),
    today: tr("How it works today"),
    scale: tr("Size and numbers"),
  };
  const hint: Record<SignalId, string> = {
    goal: tr("Say what you want to achieve."),
    people: tr("Say who is involved or affected."),
    timeline: tr("Say by when it should be done."),
    today: tr("Say how it works today."),
    scale: tr("Add a number: people, shops, budget."),
  };
  if (!command) {
    return (
      <div className="cp-screen">
        <p className="cp-screen-t">{tr("Use the Command Box to generate Plan")}</p>
        <p className="cp-screen-s">{tr("Your personal AI consultant is chosen from it, and every consulting method is drafted here.")}</p>
        {/* What the plan will look like: the Cockpit's own list, still empty, so
            the screen already shows what it is for (the mockup's second frame). */}
        <div className="cp-plan" aria-hidden="true">
          <div className="cp-plan-head"><span className="cp-plan-bar w40" /><span className="cp-plan-pill" /></div>
          {[64, 48, 72, 40, 56, 44].map((w, i) => (
            <div key={i} className="cp-plan-row" style={{ "--w": `${w}%`, "--i": i } as React.CSSProperties}>
              <span className="cp-plan-node" />
              <span className="cp-plan-lines"><span className="cp-plan-bar" /><span className="cp-plan-bar sub" /></span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  const count = SIGNALS.filter(id => found[id]).length;
  const missing = nextMissing(found);
  return (
    <div className="cp-screen is-reading">
      <div className="cp-know">
        <div className="cp-know-head">
          <span className="cp-know-t">{tr("What the Architekt knows")}</span>
          <span className="cp-know-n">{tr("{n} of {total}", { n: String(count), total: String(SIGNALS.length) })}</span>
        </div>
        <div className="cp-meter" role="meter" aria-valuemin={0} aria-valuemax={SIGNALS.length} aria-valuenow={count}
          aria-label={tr("What the Architekt knows")}>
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
    </div>
  );
}

/** After Run: what is happening, until the project opens. */
function Progress({ plan }: { plan: StartPlan | null }) {
  const tr = useT();
  const tpl = plan ? templateById(plan.kind) : null;
  const steps = [
    { t: tr("Reading your project"), d: "", s: "done" },
    { t: tpl ? tr("Your consultant: {type}", { type: tpl.type }) : tr("Choosing your consultant…"), d: plan?.reason ?? "", s: plan ? "done" : "now" },
    { t: tr("Drafting every method"), d: "", s: plan ? "now" : "todo" },
  ];
  return (
    <div className="cp-guide">
      <div className="cp-hello">
        <AgentMascot role="consultant" size={52} state="thinking" />
        <p className="cp-lead">{tr("Your consultant is getting ready.")}</p>
      </div>
      <ol className="cp-steps" aria-live="polite">
        {steps.map((s, i) => (
          <li key={i} className={`cp-step is-${s.s}`}>
            <span className="cp-node" aria-hidden="true">
              {s.s === "done" ? <IconCheck size={12} /> : s.s === "now" ? <span className="spinner" /> : i + 1}
            </span>
            <span className="cp-step-t">
              <span className="cp-step-l">{s.t}</span>
              {s.d && <span className="cp-step-d">{s.d}</span>}
            </span>
          </li>
        ))}
      </ol>
      {/* The methods this project gets, the moment they are known: they arrive
          one after the other, then the project opens with each one drafted. */}
      {plan && plan.methods.length > 0 && (
        <div className="cp-picked">
          <span className="cp-picked-t">{tr("Your consulting methods")}</span>
          <ul>
            {plan.methods.map((m, i) => (
              <li key={m} style={{ "--i": i } as React.CSSProperties}>{m}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Command Prompts: one card per list; a click writes it into the box. */
function CommandPrompts({ onUse }: { onUse: (t: PromptTemplate) => void }) {
  const tr = useT();
  return (
    <div className="cp-page">
      <p className="cp-sub">{tr("Pick the list closest to your project. It goes into the Command Pad: click a line and type.")}</p>
      <ul className="cp-lib">
        {PROMPT_TEMPLATES.map(t => (
          <li key={t.id}>
            <button type="button" className="cp-lib-card" onClick={() => onUse(t)}>
              <span className="cp-lib-t">{tr(t.title)}</span>
              <span className="cp-lib-b">{tr(t.blurb)}</span>
              <span className="cp-lib-items">
                {t.items.map(i => <span key={i}>{tr(i)}</span>)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Success Examples: a command, the consultant and methods it leads to, and the plan in one line. */
function Examples({ onUse }: { onUse: (x: SuccessExample) => void }) {
  const tr = useT();
  return (
    <div className="cp-page">
      <p className="cp-sub">{tr("Examples of a good first command and what it leads to. Take one and change it to your project.")}</p>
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
              <button type="button" className="cp-ex-use" onClick={() => onUse(x)}>
                {tr("Use this command")}<IconArrow size={13} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Consultant Support: help for someone who is stuck (Patryk: "der User braucht
 * Hilfe"). The questions people ask before their first command, answered here
 * at once — no model call, so asking costs nothing and never waits.
 */
function ConsultantSupport() {
  const tr = useT();
  const faq: { q: string; a: string }[] = [
    { q: tr("What should I write?"), a: tr("What you want to achieve, for whom, and by when. Three or four sentences are enough. Unsure? Open Command Prompts, take a list and fill in its lines, or start from a Success Example.") },
    { q: tr("What happens when I press Run?"), a: tr("We read what you wrote and choose the consultant that fits. It drafts every consulting method for your project, on this side, and its chat opens on the left.") },
    { q: tr("What are consulting methods?"), a: tr("Proven tools consultants use, such as a stakeholder map or a risk register. Each one looks at your project from one side.") },
    { q: tr("Do I have to answer an interview?"), a: tr("No. The methods are drafted from your first command. If you want them sharper, your consultant asks a few questions, one at a time.") },
  ];
  const [asked, setAsked] = useState<number[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [asked]);
  return (
    <div className="cp-page cp-help">
      <div className="cp-hello">
        <AgentMascot role="coach" size={48} />
        <p className="cp-bubble">{tr("Hi, I'm here to help. Stuck somewhere? Pick a question.")}</p>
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

/** May the user make one more consultant of this type? The plan caps both the type and the whole team. */
function canCreate(kind: string, agents: Agent[], perType: number, maxAgents: number): boolean {
  const tpl = templateById(kind);
  const active = agents.filter(a => a.type === "consultant" && !a.archived_at);
  const mine = active.filter(a => holdsSlot(a) && a.tagline === tpl.sub).length;
  return mine < perType && active.length < maxAgents;
}


/** The command being written, kept in this browser. Never throws: blocked storage just keeps nothing. */
const COMMAND_KEY = "agxp.command-draft";
function readCommand(): string {
  try { return window.localStorage.getItem(COMMAND_KEY) ?? ""; } catch { return ""; }
}
function keepCommand(text: string): void {
  try {
    if (text.trim()) window.localStorage.setItem(COMMAND_KEY, text.slice(0, MAX));
    else window.localStorage.removeItem(COMMAND_KEY);
  } catch { /* storage blocked: nothing kept */ }
}
