"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Agent } from "@/lib/agents";
import { holdsSlot, TYPE_CATALOG } from "@/lib/agent-types";
import { useEntitlement } from "@/lib/entitlement";
import { methodBlurb } from "@/lib/method-labels";
import { PROMPT_TEMPLATES, templateText, caretFor, nextField, firstEmptyField, cleanPrompt, type PromptTemplate } from "@/lib/prompt-templates";
import { requestStartPlan, requestMethodDraft, existingFor, templateById, StartError } from "@/lib/start-flow";
import type { DraftState } from "@/lib/method-draft";
import type { StartPlan } from "@/lib/start-plan";
import { describeDbError } from "@/lib/db-error";
import { useT } from "@/lib/language";
import { AgentMascot } from "@/components/layout/agent-mascot";
import { RightTabs, type RightView } from "@/components/layout/right-tabs";
import { IconAlert, IconArrow, IconBack, IconCheck, IconList, IconSearch, IconUsers, IconX } from "@/components/layout/agxp-icons";

/** What the screen needs to put the team into the project. */
export interface Activation { prompt: string; plan: StartPlan; reuse: Agent | null }

/** What the Cockpit shows before there is a project: the guide, or one of the three buttons' pages. */
type Page = "guide" | "library" | "methods";
/** Where the start is: writing, then the consultant being chosen, then the project being opened. */
type Phase = "write" | "choosing" | "starting";

const MAX = 6000;

/**
 * The start screen (meeting 2026-11-27, after Ana's Prompt Pad of 2026-11-26).
 *
 * Left, the landing: one question, one big empty field (Patryk: "die schwarze
 * Box muss komplett leer sein"), three buttons — Prompt Library, Consulting
 * Methods, Activate Assistant — and Run. Right, the Cockpit, larger than the
 * field's side and working like a browser: it guides by default ("we choose
 * your personal AI consultant after your first prompt"), and each of the three
 * buttons opens its page there, so the field keeps its room and what is typed
 * in it stays in view.
 *
 * Run does everything in one go: the consultant is chosen (or the user's own
 * of that type reused), the first draft of every method is started, and the
 * chat with the consultant opens on the left with the Cockpit's methods
 * filling in beside it. No confirmation screen in between — every button has
 * to earn its place (Patryk: "jeder Button wird hinterfragt").
 */
export function StartWorkspace({ agents, onActivate, onDraft, leftShare = 1 }: {
  agents: Agent[];
  /** Puts the team into the project and opens the chat. Throws on failure. */
  onActivate: (a: Activation) => Promise<void>;
  /** The first method draft, written in the background once the consultant is chosen. */
  onDraft?: (draft: DraftState | null) => void;
  /** The field's share of the row; the Cockpit has 1.2. */
  leftShare?: number;
}) {
  const tr = useT();
  const { plan: account } = useEntitlement();
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("write");
  const [plan, setPlan] = useState<StartPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [side, setSide] = useState<RightView>("methods");
  const [page, setPage] = useState<Page>("guide");
  /** Below ~1000px only one side is drawn: which one. */
  const [pane, setPane] = useState<"field" | "cockpit">("field");

  const areaRef = useRef<HTMLTextAreaElement>(null);
  const prompt = cleanPrompt(text);
  const busy = phase !== "write";
  const ready = prompt.length > 0 && text.length <= MAX && !busy;

  // Where the caret goes after a list is written in: its first empty line.
  const caretAt = useRef<number | null>(null);
  useEffect(() => {
    const el = areaRef.current;
    if (caretAt.current === null || !el) return;
    const at = caretAt.current;
    caretAt.current = null;
    el.focus();
    el.setSelectionRange(at, at);
  }, [text, pane]);

  /** A button's page in the Cockpit; the same button again goes back to the guide. */
  function openPage(p: Page) {
    setSide("methods");
    setPage(cur => (cur === p ? "guide" : p));
    setPane("cockpit");
  }
  function openAssistant() {
    setSide(cur => (cur === "coach" ? "methods" : "coach"));
    setPane("cockpit");
  }
  const backToField = () => { setPane("field"); setPage("guide"); };

  function insertTemplate(t: PromptTemplate) {
    const list = templateText(t, tr);
    const head = text.trimEnd();
    const next = head ? `${head}\n\n${list}` : list;
    caretAt.current = (head ? head.length + 2 : 0) + (firstEmptyField(list) ?? list.length);
    setText(next);
    setPage("guide");
    setPane("field");
  }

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
    setSide("methods");
    setPage("guide");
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
    } catch (e) {
      draftRun.current++;
      onDraft?.(null);
      setError(e instanceof StartError ? tr(e.message) : describeDbError(e, "Starting the consultant"));
      setPhase("write");
    }
  }

  return (
    <main id="main-content" tabIndex={-1} className="workspace start-ws"
      data-active={pane === "field" ? "consultant" : "coach"} data-coach="split">
      <h1 className="visually-hidden">{tr("New task")}</h1>

      <div className="slot" data-role="consultant" style={{ flexGrow: leftShare }}>
        <section className="panel pp" aria-labelledby="pp-ask">
          <div className="pp-col">
            <label id="pp-ask" htmlFor="pp-area" className="pp-ask">{tr("Where do you need advice?")}</label>
            <p className="pp-hint">{tr("Describe your project in a few sentences, or take a list from the Prompt Library and fill it in.")}</p>

            <div className="pp-field" data-busy={busy || undefined}>
              <textarea id="pp-area" ref={areaRef} className="pp-area" value={text} maxLength={MAX}
                readOnly={busy} spellCheck autoFocus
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
              {/* One bar inside the field: the three helps on the left, Run on the right —
                  everything you can do with what you wrote, in one place. */}
              <div className="pp-bar">
              <div className="pp-tools" role="group" aria-label={tr("Help with your prompt")}>
                <button type="button" className="pp-tool" aria-pressed={side === "methods" && page === "library"}
                  onClick={() => openPage("library")}>
                  <IconList size={15} />{tr("Prompt Library")}
                </button>
                <button type="button" className="pp-tool" aria-pressed={side === "methods" && page === "methods"}
                  onClick={() => openPage("methods")}>
                  <IconSearch size={15} />{tr("Consulting Methods")}
                </button>
                <button type="button" className="pp-tool" aria-pressed={side === "coach"}
                  onClick={openAssistant}>
                  <IconUsers size={15} />{tr("Activate Assistant")}
                </button>
              </div>
              <button type="button" className="pp-run" disabled={!ready} onClick={run}
                aria-keyshortcuts="Control+Enter Meta+Enter"
                title={tr("Run (Ctrl + Enter)")}>
                {busy ? <><span className="spinner" aria-hidden="true" />{tr("Running…")}</> : <>{tr("Run")}<IconArrow size={15} /></>}
              </button>
              </div>
            </div>
            <p className="pp-keys">
              {text.length > MAX * 0.8
                ? <span className="pp-count">{text.length.toLocaleString()} / {MAX.toLocaleString()}</span>
                : <><kbd>Tab</kbd> {tr("next line")} <span className="pp-keys-dot">·</span> <kbd>Ctrl</kbd> <kbd>Enter</kbd> {tr("run")}</>}
            </p>

            {error && (
              <div className="inline-error pp-error" role="alert">
                <IconAlert size={14} /><p className="ie-detail">{error}</p>
              </div>
            )}
          </div>
        </section>
      </div>

      <div className="seam is-static" aria-hidden="true"><span className="seam-rail" /></div>

      {/* data-view stays "methods": the workspace hides the Cockpit panel under
          "coach" because there the Assistant is a panel of its own. Here the
          one panel draws both, so the tabs only change what is inside it. */}
      <div className="slot coach-slot split" data-role="coach" data-view="methods" style={{ flexGrow: 1.2 }}>
        <section className="panel methods-panel cp" aria-label={tr("Cockpit")}>
          <header className="cp-head">
            <button type="button" className="cp-to-field" onClick={backToField}>
              <IconBack size={13} />{tr("Your prompt")}
            </button>
            <RightTabs view={side} onChange={v => { setSide(v); if (v === "methods") setPage("guide"); }} />
            {side === "methods" && page !== "guide" && (
              <button type="button" className="cp-close" onClick={() => setPage("guide")} aria-label={tr("Close")}>
                <IconX size={14} />
              </button>
            )}
          </header>
          <div className="cp-body">
            {side === "coach"
              ? <AssistantHelp />
              : page === "library"
                ? <Library onUse={insertTemplate} />
                : page === "methods"
                  ? <MethodGlossary />
                  : <Guide phase={phase} hasText={prompt.length > 0} plan={plan} />}
          </div>
        </section>
      </div>
    </main>
  );
}

/**
 * The Cockpit before the first prompt: what happens, in three steps, the one
 * the person is on lit. After Run the same three steps become the progress.
 */
function Guide({ phase, hasText, plan }: { phase: Phase; hasText: boolean; plan: StartPlan | null }) {
  const tr = useT();
  const tpl = plan ? templateById(plan.kind) : null;
  const steps = phase === "write"
    ? [
      { t: tr("Describe your project"), d: tr("On the left, in your own words. The Prompt Library has lists to fill in."), s: hasText ? "done" : "now" },
      { t: tr("Press Run"), d: tr("We choose the consultant that fits your project."), s: hasText ? "now" : "todo" },
      { t: tr("Read your consulting methods"), d: tr("Every method is drafted here at once. Sharpen them in the chat with your consultant."), s: "todo" },
    ]
    : [
      { t: tr("Reading your project"), d: "", s: "done" },
      { t: tpl ? tr("Your consultant: {type}", { type: tpl.type }) : tr("Choosing your consultant…"), d: plan?.reason ?? "", s: plan ? "done" : "now" },
      { t: tr("Drafting every method"), d: "", s: plan ? "now" : "todo" },
    ];
  return (
    <div className="cp-guide">
      <div className="cp-hello">
        <AgentMascot role="consultant" size={56} state={phase === "write" ? "idle" : "thinking"} />
        <p className="cp-lead">
          {phase === "write"
            ? tr("We choose your personal AI consultant after your first prompt.")
            : tr("Your consultant is getting ready.")}
        </p>
      </div>
      <ol className="cp-steps" aria-live="polite">
        {steps.map((s, i) => (
          <li key={i} className={`cp-step is-${s.s}`}>
            <span className="cp-node" aria-hidden="true">
              {s.s === "done" ? <IconCheck size={12} /> : phase !== "write" && s.s === "now" ? <span className="spinner" /> : i + 1}
            </span>
            <span className="cp-step-t">
              <span className="cp-step-l">{s.t}</span>
              {s.d && <span className="cp-step-d">{s.d}</span>}
            </span>
          </li>
        ))}
      </ol>
      {/* Where the methods will be: the Cockpit's own list, empty, so the first
          look already shows what this side is for. It breathes while they are written. */}
      <div className="cp-preview" aria-hidden="true" data-live={phase !== "write" || undefined}>
        <span className="cp-preview-t">{tr("Consulting Methods")}</span>
        {[68, 52, 74, 44, 60].map((w, i) => (
          <span key={i} className="cp-ghost" style={{ "--w": `${w}%`, "--i": i } as React.CSSProperties}>
            <span className="cp-ghost-dot" /><span className="cp-ghost-l" />
          </span>
        ))}
      </div>
    </div>
  );
}

/** The Prompt Library: one card per list; a click writes it into the field. */
function Library({ onUse }: { onUse: (t: PromptTemplate) => void }) {
  const tr = useT();
  return (
    <div className="cp-page">
      <h2 className="cp-title">{tr("Prompt Library")}</h2>
      <p className="cp-sub">{tr("Pick the list closest to your project. It goes into the field on the left: click a line and type.")}</p>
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

/** Every consulting method the app has, with what it does in plain words. To read, not to pick. */
function MethodGlossary() {
  const tr = useT();
  const [q, setQ] = useState("");
  const names = useMemo(() => {
    const set = new Set<string>();
    for (const t of TYPE_CATALOG.consultant) for (const m of [...t.primary, ...t.secondary]) set.add(m);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, []);
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? names.filter(n => n.toLowerCase().includes(needle) || methodBlurb(n).toLowerCase().includes(needle))
    : names;
  return (
    <div className="cp-page">
      <h2 className="cp-title">{tr("Consulting Methods")}</h2>
      <p className="cp-sub">{tr("The methods your consultant works with. Which ones your project gets is decided after Run.")}</p>
      <label className="cp-search">
        <IconSearch size={14} />
        <input type="search" value={q} onChange={e => setQ(e.target.value)}
          placeholder={tr("Search {n} methods", { n: String(names.length) })} aria-label={tr("Search the methods")} />
      </label>
      {shown.length > 0 ? (
        <dl className="cp-gloss">
          {shown.map(n => <div key={n}><dt>{n}</dt><dd>{methodBlurb(n)}</dd></div>)}
        </dl>
      ) : <p className="cp-sub">{tr("No method matches.")}</p>}
    </div>
  );
}

/**
 * Activate Assistant: help for someone who is stuck (Patryk: "der User braucht
 * Hilfe"). The questions people ask before their first prompt, answered here
 * at once — no model call, so asking costs nothing and never waits.
 */
function AssistantHelp() {
  const tr = useT();
  const faq: { q: string; a: string }[] = [
    { q: tr("What should I write?"), a: tr("What you want to achieve, for whom, and by when. Three or four sentences are enough. Unsure? Open the Prompt Library, take a list and fill in its lines.") },
    { q: tr("What happens when I press Run?"), a: tr("We read what you wrote and choose the consultant that fits. It drafts every consulting method for your project, here in the Cockpit, and its chat opens on the left.") },
    { q: tr("What are consulting methods?"), a: tr("Proven tools consultants use, such as a stakeholder map or a risk register. Each one looks at your project from one side. Consulting Methods lists them all.") },
    { q: tr("Do I have to answer an interview?"), a: tr("No. The methods are drafted from your first prompt. If you want them sharper, your consultant asks a few questions, one at a time.") },
  ];
  const [asked, setAsked] = useState<number[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [asked]);
  return (
    <div className="cp-page cp-help">
      <div className="cp-hello">
        <AgentMascot role="coach" size={48} />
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

/** May the user make one more consultant of this type? The plan caps both the type and the whole team. */
function canCreate(kind: string, agents: Agent[], perType: number, maxAgents: number): boolean {
  const tpl = templateById(kind);
  const active = agents.filter(a => a.type === "consultant" && !a.archived_at);
  const mine = active.filter(a => holdsSlot(a) && a.tagline === tpl.sub).length;
  return mine < perType && active.length < maxAgents;
}
