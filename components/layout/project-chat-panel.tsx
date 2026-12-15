"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Agent, AgentType } from "@/lib/agents";
import type { Project } from "@/lib/projects";
import { type MemoryNote } from "@/lib/message-markers";
import { loadAgentMemory, memoryLines, EMPTY_MEMORY, type AgentMemory } from "@/lib/agent-memory";
import { useAuth } from "@/lib/auth-context";
import { useEntitlement } from "@/lib/entitlement";
import { memoryAllowed } from "@/lib/memory-pref";
import { deliverableFor, DOCUMENT_NAME, isDeliverableCommand, skipStationPrompt, discussMethodPrompt, optimizeMethodsPrompt, refineMethodPrompt } from "@/lib/deliverables";
import { kindFor } from "@/lib/agent-types";
import { experienceFor } from "@/lib/agent-level";
import { refreshLevel, useMascotLevel } from "@/lib/mascot-level";
import { handleCodeCopyClick } from "@/lib/markdown";
import { peerTranscript, previewLine, isReadAlongCommand, isReviewCommand, type PeerContext, type PanelSnapshot, type RailControls } from "@/lib/peer-context";
import { parseEntries, deriveConversation } from "@/lib/conversation-state";
import { useAgentConversation, type ReplyInfo } from "@/lib/use-agent-conversation";
import { useMascotChoreography } from "@/lib/use-mascot-choreography";
import { useReadAlongNudge } from "@/lib/use-read-along-nudge";
import { useChoiceKeys } from "@/lib/use-choice-keys";
import type { DeliverableDoc } from "@/components/layout/deliverable-view";
import { ConfirmDialog } from "@/components/layout/confirm-dialog";
import { IconArrow, IconRefresh } from "@/components/layout/agxp-icons";
import { useT } from "@/lib/language";
import { ChatHead } from "@/components/layout/chat/chat-head";
import { ChatComposer } from "@/components/layout/chat/chat-composer";
import { ChatMessage, ChatStreaming } from "@/components/layout/chat/chat-message";
import { ChatQuestionnaire } from "@/components/layout/chat/chat-questionnaire";
import type { Questionnaire } from "@/lib/questionnaire";

const OPENING: Record<AgentType, string> = {
  consultant: "Hey, what can I do for you today?",
  // The Assistant is a help beside the consultant, not a second adviser (Ana, 2026-12-04).
  coach: "Hi, I'm your assistant. Select any words in your consultant's answers or the document and ask me what they mean, or ask me anything about your project.",
};

/** A selection handed to the Assistant (components/layout/selection-ask.tsx). */
export interface AskRequest { id: number; mode: "explain" | "quote"; text: string }

/** Scrolled further than this, the head shows its hairline. */
const STUCK_AFTER_PX = 4;
/** Progress jumps at least this far before the mascot is pleased about it. */
const PLEASED_STEP = 10;
const PROUD_MS = 1200;
const PLEASED_MS = 400;
const GLANCE_UP_MS = 1200;

/** Only a precise pointer gets the composer focused back for it; on a phone
 *  that would pull the keyboard up after every answer. */
function hasFinePointer(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches;
}

export function ProjectChatPanel({ project, role, agent, projectCount = 0, peer, idle = false, unread = false, keyboardActive = true, headExtra, hideRail = false, topRow, openingMessage, onOpeningSent, questionnaire, onAnswerQuestionnaire, onProjectNamed, onActivity, onOpenDoc, onChangeAgent, onSnapshot, onFocusPanel, onMinimise, ask }: {
  project: Project; role: AgentType; agent: Agent;
  /** How many of the user's projects this agent has worked on, this one included. */
  projectCount?: number;
  onProjectNamed?: (name: string) => void;
  /** Fires when a reply lands — the screen marks the tab on stacked layouts,
   *  where only one panel is on screen at a time. */
  onActivity?: () => void;
  /** Opens the finished deliverable in the full document view (owned by the screen). */
  onOpenDoc?: (doc: DeliverableDoc) => void;
  /** Drops this agent so the panel falls back to the picker — the same escape
   *  hatch AgentPickerPanel offers before Start, now also reachable mid-chat. */
  onChangeAgent?: () => void;
  /** The other agent's conversation on this project, handed down by the screen. */
  peer?: PeerContext;
  /** The other panel has read its stored conversation (see PanelSnapshot.loaded). */
  peerLoaded?: boolean;
  /** True when this is the narrow panel — it waits rather than leads. */
  idle?: boolean;
  /** An answer landed here while the user was looking at the other panel. */
  unread?: boolean;
  /** The panel the keyboard belongs to. Both panels are mounted at once, so
   *  only this one answers the number keys and gets its composer focused
   *  back after a reply. */
  keyboardActive?: boolean;
  /** Publishes this panel's state upward; the screen routes it to the other one. */
  onSnapshot?: (s: PanelSnapshot) => void;
  /** Hands this panel the room. */
  onFocusPanel?: () => void;
  /** Folds this panel away into the pill. Only the Coach is given one. */
  onMinimise?: () => void;
  /** Rendered in the head beside the document button — the folded Coach
   *  lives here, so it takes no room of its own. */
  headExtra?: React.ReactNode;
  /** The document pill is drawn elsewhere (the Methods panel) while that is on screen. */
  hideRail?: boolean;
  /** A row above the head: the Methods / Coach tabs, when this is the right-hand side. */
  topRow?: React.ReactNode;
  /** What the person wrote on the Prompt Pad: sent once, as the first message,
   *  when the conversation is empty and has been read. */
  openingMessage?: string;
  onOpeningSent?: () => void;
  /** The follow-up questionnaire of a workflow project (2026-12-15): drawn in the
   *  consultant's chat, below the conversation, until it is answered or skipped. */
  questionnaire?: Questionnaire | null;
  onAnswerQuestionnaire?: (round: number, answers: Record<string, string[]> | null) => Promise<void>;
  /** Text selected elsewhere on the screen and handed to the Assistant: "explain"
   *  asks at once, "quote" puts it above the composer for a question of your own. */
  ask?: AskRequest | null;
}) {
  // The document depends on the agent's TYPE, not only on its role: a Solution
  // Architect writes an Architecture Blueprint, a Change Manager an Adoption Plan.
  const deliverable = deliverableFor(role, kindFor(agent));
  /** The mascot's earned look, 1-5: milestones of real work (lib/agent-level.ts). */
  const mascotLevel = useMascotLevel(agent.id);
  const mascot = useMascotChoreography(mascotLevel);

  // What the agent brings from this user's earlier projects, plus what it
  // picked up during this session.
  const tr = useT();
  const [memory, setMemory] = useState<AgentMemory>(EMPTY_MEMORY);
  const [learned, setLearned] = useState<MemoryNote[]>([]);
  const { user } = useAuth();
  const memoryOn = memoryAllowed(user?.user_metadata as Record<string, unknown> | undefined);
  /** What the screen reader hears when an answer lands. */
  const [announce, setAnnounce] = useState("");
  /** "Change agent" asks first — it is a one-click way to lose your place. */
  const [confirmChange, setConfirmChange] = useState(false);
  /** The agent looks at the composer while you are writing to it. */
  const [attentive, setAttentive] = useState(false);
  /** The head's hairline appears only once content has scrolled beneath it. */
  const [stuck, setStuck] = useState(false);
  /** Set by Restore in the version history: Open shows this version instead
   *  of the newest. Remembers how many versions there were, so a real new
   *  version supersedes it without an effect having to reset it. */
  const [restore, setRestore] = useState<{ version: number; atCount: number } | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** Was the composer focused when the request went out? */
  const composerHadFocus = useRef(false);

  const totalProjects = agent.last_projects.length + projectCount;
  const level = experienceFor(mascotLevel);

  function buildDoc(content: string, title: string, createdAt: string, version: number): DeliverableDoc {
    return { title, role, agentId: agent.id, agentName: agent.name, agentProjects: totalProjects, projectName: project.name, content, createdAt, version };
  }

  function onReply({ parsed, isDoc, stopped, createdAt, version, progressBefore }: ReplyInfo) {
    onActivity?.();
    const preview = previewLine(parsed.text);
    setAnnounce(stopped ? `${agent.name} stopped. ${preview}`
      : isDoc ? `${agent.name} finished the ${DOCUMENT_NAME}.`
      : `${agent.name} replied: ${preview}`);
    // Anything the agent decided to remember shows up in the profile right
    // away, and travels with it into the next project.
    if (parsed.memories.length) setLearned(prev => [...prev, ...parsed.memories]);
    // Stopped on purpose: kept, but nothing to celebrate or open.
    if (stopped) { mascot.setOrb("idle"); return; }
    mascot.playSuccess();
    // The document is the moment worth showing — open it right away instead
    // of leaving the user to find a card in the scrollback.
    if (isDoc) {
      onOpenDoc?.(buildDoc(parsed.text, DOCUMENT_NAME, createdAt, version));
      mascot.glanceAt("result");
    }
    // The reply is stored before the stream closes, so counting the agent's
    // work now includes it. A reply that earns a level plays the level-up
    // (useMascotChoreography, when the level rises) and nothing else: one
    // reaction per answer, never several fighting over the same animation.
    // Otherwise a finished document outranks real progress, and a question
    // back or suggested answers only move the eyes — that happens on most
    // replies, so it gets no head motion at all.
    void refreshLevel(agent.id).then(rose => {
      if (rose) return;
      if (isDoc) mascot.react("proud", PROUD_MS);
      else if (parsed.progress !== null && parsed.progress - progressBefore >= PLEASED_STEP) mascot.react("pleased", PLEASED_MS);
      else if (/[?？]\s*$/.test(parsed.text)) mascot.glanceAt("up", GLANCE_UP_MS);
      else if (parsed.choices.length > 0) mascot.glanceAt("card");
    });
  }

  const chat = useAgentConversation({
    project, role, agent, deliverable,
    // Lernnotizen switched off in the privacy settings: the agent starts every
    // project without what it learned in earlier ones (lib/memory-pref.ts).
    // Projects BEFORE this one: the count includes the project on screen, so
    // a brand-new account's first project told the agent they had worked
    // together once already ("Willkommen zurück!", tester 2026-11-01).
    context: () => ({ memory: memoryOn ? memoryLines(memory, learned) : [], experience: { level, projects: Math.max(0, totalProjects - 1) }, peer }),
    onProjectNamed,
    onStart: isGenerating => {
      composerHadFocus.current = !!inputRef.current && document.activeElement === inputRef.current;
      mascot.setOrb(isGenerating ? "working" : "thinking");
    },
    onDelta: () => mascot.setOrb("speaking"),
    onReply,
    onStoppedEmpty: () => { mascot.setOrb("idle"); setAnnounce(`${agent.name} stopped.`); },
    onError: mascot.playError,
  });
  const { messages, loaded, loadError, sending, streamText, leavingId } = chat;
  const { plan, loading: planLoading } = useEntitlement();

  // Every message parsed once per change of the list, not once per use per render.
  const entries = useMemo(() => parseEntries(messages, deliverable.title), [messages, deliverable.title]);
  const convo = useMemo(() => deriveConversation(entries), [entries]);
  const { pct, station, docs, versionOf, lastAssistantIdx } = convo;

  // Memory is read from the user's other projects with this agent, so the
  // current one is excluded — an agent should not "remember" today's answers.
  // A failure only means it starts without them; the chat itself still works.
  const [memoryRead, setMemoryRead] = useState(false);
  useEffect(() => {
    let alive = true;
    loadAgentMemory(agent.id, role, project.id)
      .then(m => { if (alive) setMemory(m); })
      .catch(e => console.warn("[chat] loading agent memory failed:", e))
      .finally(() => { if (alive) setMemoryRead(true); });
    return () => { alive = false; };
  }, [agent.id, role, project.id]);

  // The Prompt Pad's text goes out as the first message — once, after the
  // conversation and the memory are read, so it carries both.
  const openingSent = useRef(false);
  useEffect(() => {
    if (!openingMessage || openingSent.current || !loaded || loadError || !memoryRead || messages.length > 0) return;
    openingSent.current = true;
    chat.send(openingMessage);
    onOpeningSent?.();
  });

  // A selection handed over with "Ask Assistant". Explain goes out at once —
  // a term that only needs explaining never enters the consultant's chat
  // (Ana, 2026-12-04); quote waits in the composer for the question. Each
  // request once, and only once the conversation is read, or it would go out
  // without its history. A request made while an answer streams waits for it.
  // The quote is the newest "quote" request until it is sent or removed.
  const [quoteCleared, setQuoteCleared] = useState(0);
  const quote = ask?.mode === "quote" && ask.id > quoteCleared ? { id: ask.id, text: ask.text } : null;
  const askDone = useRef(0);
  useEffect(() => {
    if (!ask || ask.mode !== "explain" || ask.id === askDone.current || !loaded || loadError || sending) return;
    askDone.current = ask.id;
    chat.send(tr("What does „{text}“ mean here? Explain it in simple words.", { text: ask.text }));
  }, [ask, loaded, loadError, sending, chat, tr]);

  // Following a streaming answer smoothly fights itself on every chunk, so the
  // scroll is instant while text is arriving and smooth otherwise.
  //
  // This scrolls the list itself rather than calling scrollIntoView on a
  // sentinel at the bottom. scrollIntoView walks up and scrolls EVERY
  // scrollable ancestor, and `overflow:hidden` still makes an element
  // programmatically scrollable — so it was quietly scrolling the panel and
  // the whole app shell down as well, taking the agent's head and the header
  // off the top of the window with no way to scroll them back.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: streamText ? "auto" : "smooth" });
  }, [messages, sending, streamText]);

  // Stacked on a phone, the panel not on screen is display:none, and that
  // throws its scroll position away: every switch between Consultant and
  // Coach landed on the first message of a long conversation. So where the
  // list was is remembered while it is visible, and put back the moment it
  // has a height again — at the end if it was there (or never got placed,
  // having loaded while hidden), where it was otherwise.
  const scrollSpot = useRef<{ top: number; atEnd: boolean } | null>(null);
  const rememberScroll = useCallback((el: HTMLDivElement) => {
    if (el.clientHeight === 0) return;
    scrollSpot.current = { top: el.scrollTop, atEnd: el.scrollHeight - el.scrollTop - el.clientHeight < 48 };
  }, []);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let shown = el.clientHeight > 0;
    const ro = new ResizeObserver(() => {
      const now = el.clientHeight > 0;
      if (now && !shown) {
        const spot = scrollSpot.current;
        el.scrollTop = !spot || spot.atEnd ? el.scrollHeight : spot.top;
      }
      shown = now;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Once the answer is in, the composer gets focus back — if this is the
  // panel the keyboard belongs to, and focus is not somewhere the person
  // put it in the meantime (the other panel, the document that just opened).
  const wasSending = useRef(false);
  useEffect(() => {
    const was = wasSending.current;
    wasSending.current = sending;
    if (!was || sending || !keyboardActive) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    if (composerHadFocus.current || hasFinePointer()) inputRef.current?.focus({ preventScroll: true });
  }, [sending, keyboardActive]);

  /*
   * What tapping a suggested answer does.
   *
   * Normally it answers: one tap, one message. But some questions take more
   * than one answer at a time — "which of these terms do you already know?"
   * is true of several at once, and sending on the first tap quietly answered
   * "no" for all the rest. When the agent marks the question with a plus
   * ([[CHOICES+]]), a tap ticks the option instead, and "Send" answers with
   * every ticked one at once, in the order the agent offered them. (It used
   * to write the option into the composer and wait for Enter; nobody saw that
   * as a multiple choice, Ana 2026-11-19: "I can only select one".)
   */
  const lastAssistantId = lastAssistantIdx >= 0 ? entries[lastAssistantIdx]?.m.id : undefined;
  const [picked, setPicked] = useState<{ for?: string; set: string[] }>({ set: [] });
  // Ticks belong to one question: a new answer starts with none.
  const ticked = useMemo(() => (picked.for === lastAssistantId ? picked.set : []), [picked, lastAssistantId]);
  const pick = useCallback((choice: string) => {
    if (!convo.multi) { chat.send(choice); return; }
    setPicked(prev => {
      const cur = prev.for === lastAssistantId ? prev.set : [];
      return { for: lastAssistantId, set: cur.includes(choice) ? cur.filter(c => c !== choice) : [...cur, choice] };
    });
  }, [convo.multi, chat, lastAssistantId]);
  const sendTicked = useCallback(() => {
    const answer = convo.choices.filter(c => ticked.includes(c));
    if (!answer.length) return;
    setPicked({ set: [] });
    chat.send(answer.join(", "));
  }, [convo.choices, ticked, chat]);
  const pickRef = useRef(pick);
  const submitRef = useRef(sendTicked);
  useLayoutEffect(() => { pickRef.current = pick; submitRef.current = sendTicked; });

  useChoiceKeys({ choices: convo.choices, active: keyboardActive, sending, panelRef, onPick: pickRef,
    onSubmit: convo.multi ? submitRef : undefined });
  // Where this agent stands with the user: how often they wrote to it, and
  // whether it spoke up by itself (a read-along or review) since they last did.
  const { userTurns, spokeUnanswered } = useMemo(() => {
    let turns = 0, lastUser = -1, lastUnprompted = -1;
    messages.forEach((m, i) => {
      if (m.role !== "user") return;
      if (isReadAlongCommand(m.content) || isReviewCommand(m.content)) lastUnprompted = i;
      else if (!isDeliverableCommand(m.content)) { turns++; lastUser = i; }
    });
    return { userTurns: turns, spokeUnanswered: lastUnprompted > lastUser };
  }, [messages]);
  useReadAlongNudge({
    // Armed only once the OTHER panel has read its own history too: the
    // Coach's loads first, and a Consultant that still reads as "0 answers,
    // 0 documents" would make everything it then loads look new — one paid
    // review of a document written weeks ago on every page load.
    // Off since the Coach became the Assistant (Ana, 2026-12-04): an assistant
    // answers when asked and does not comment on the consultant by itself.
    enabled: false, loaded, hasHistory: messages.length > 0,
    peerTurns: peer?.turns ?? 0, peerDocs: peer?.docs ?? 0, userTurns, spokeUnanswered,
    sending, sendRef: chat.sendRef,
  });

  // What this panel tells the screen about itself: the transcript the other
  // agent gets to read, and the last line its pill/idle preview shows. Held
  // in a ref so the effect below fires on real changes only — passing the
  // callback itself as a dependency would republish on every render, and the
  // screen writing that back down would spin the two panels against each other.
  const snapCb = useRef(onSnapshot);
  useEffect(() => { snapCb.current = onSnapshot; });

  const latest = docs.length;
  const restoredVersion = restore && restore.atCount === latest && restore.version < latest ? restore.version : null;
  const currentVersion = restoredVersion ?? latest;

  function docFor(version: number): DeliverableDoc | null {
    const d = docs[version - 1];
    return d ? buildDoc(d.p.text, DOCUMENT_NAME, d.m.created_at, version) : null;
  }
  function openVersion(version: number) {
    const doc = docFor(version);
    if (doc) onOpenDoc?.(doc);
  }

  // The station by its label first, then by number: the agenda grows (the
  // method sheet added four stations on 2026-10-23), and a [[TOPIC: 6/12]]
  // written before that counts against the old one — "Step 6 of 12 · Target
  // state" over a rail whose sixth station is Pain points.
  const byLabel = station
    ? deliverable.stations.findIndex(s => s.label.trim().toLowerCase() === station.label.trim().toLowerCase())
    : -1;
  const stationIdx = byLabel >= 0 ? byLabel : station ? station.index - 1 : (messages.length > 0 ? 0 : -1);
  const stationLabel = deliverable.stations[Math.max(0, stationIdx)]?.label || station?.label || "";
  // How many stations this conversation has: the plan's cap on the agenda,
  // the same cap the chat route gives the agent. A capped plan is told it has
  // three of eight, so the rail draws three and locks the rest. Not the
  // marker's total: an old marker would lock stations the plan includes and
  // tell a Max account to upgrade. While the plan loads, nothing is locked.
  const totalStations = planLoading || plan.stations === null
    ? deliverable.stations.length
    : Math.min(plan.stations, deliverable.stations.length);

  // "Skip this step" — for the station the interview is on now, at any time
  // (Ana 2026-11-19). Drawn on that station in the Methods panel, and in a bar
  // above the composer; on a wide screen the Consultant's bar is hidden,
  // because the Methods panel beside it already offers it. Not on the last station: skipping
  // that one means "write the document", which has its own button. Not once
  // a document exists: the interview is over.
  // Never on the Assistant: it runs no interview, even where an old Coach conversation still carries TOPIC markers.
  const canSkip = role === "consultant" && !!station && stationIdx >= 0 && stationIdx < totalStations - 1 && pct < 100 && docs.length === 0;
  const skipStation = () => chat.send(skipStationPrompt(stationLabel));

  // The document rail, handed to the screen so the Methods panel can draw it.
  const versions = useMemo(
    () => docs.map((d, i) => ({ version: i + 1, createdAt: d.m.created_at })), [docs]);
  const currentDoc = useMemo<DeliverableDoc | null>(() => {
    const d = docs[currentVersion - 1];
    return d ? {
      title: DOCUMENT_NAME, role, agentId: agent.id, agentName: agent.name,
      agentProjects: totalProjects, projectName: project.name, content: d.p.text,
      createdAt: d.m.created_at, version: currentVersion,
    } : null;
  }, [docs, currentVersion, role, agent.id, agent.name, totalProjects, project.name]);
  // One object whose identity never changes; what it calls is read at call time.
  const fns = useRef<RailControls>({
    generate: () => {}, regenerate: () => {}, openVersion: () => {}, restoreVersion: () => {}, skip: () => {}, discuss: () => {}, optimize: () => {}, refine: () => {},
  });
  useEffect(() => {
    fns.current = {
      generate: () => chat.send(deliverable.generatePrompt),
      regenerate: () => chat.send(deliverable.regeneratePrompt),
      openVersion,
      restoreVersion: v => setRestore({ version: v, atCount: latest }),
      skip: skipStation,
      discuss: label => chat.send(discussMethodPrompt(label)),
      optimize: () => chat.send(optimizeMethodsPrompt()),
      refine: (label, draft) => chat.send(refineMethodPrompt(label, draft)),
    };
  });
  const controls = useMemo<RailControls>(() => ({
    generate: () => fns.current.generate(),
    regenerate: () => fns.current.regenerate(),
    openVersion: v => fns.current.openVersion(v),
    restoreVersion: v => fns.current.restoreVersion(v),
    skip: () => fns.current.skip(),
    discuss: label => fns.current.discuss(label),
    optimize: () => fns.current.optimize(),
    refine: (label, draft) => fns.current.refine(label, draft),
  }), []);

  useEffect(() => {
    // Error lines are not something the agent said, and commands are not
    // something the person wrote.
    const said = entries.filter(e => !e.isError && !e.isCommand);
    const turns = said.map(e => ({ role: e.m.role, content: e.m.content }));
    const answers = said.filter(e => e.m.role === "assistant");
    const last = answers[answers.length - 1];
    const lastLine = (last && previewLine(last.p.text)) || OPENING[role];
    snapCb.current?.({
      name: agent.name, transcript: peerTranscript(turns, agent.name), lastLine, loaded,
      agentTurns: answers.length, docCount: docs.length, pct, station, methods: convo.methods, refinedCount: convo.refinedCount,
      rail: {
        title: DOCUMENT_NAME, totalStations, stationIdx, stationLabel, currentDoc,
        version: currentVersion, restored: restoredVersion !== null, versions, canSkip,
      },
      controls, busy: sending,
    });
  }, [entries, loaded, sending, agent.name, role, docs.length, pct, station, deliverable.title, totalStations,
      stationIdx, stationLabel, currentDoc, currentVersion, restoredVersion, versions, controls, canSkip, convo.methods, convo.refinedCount]);

  const busy = sending || !!leavingId;
  // The second agent is the Assistant, whatever type it was created from
  // (Ana, 2026-12-11: "it should be just assistant, because it is not a coach anymore").
  const shownAgent = role === "coach" ? { ...agent, name: tr("Assistant") } : agent;

  return (
    <section ref={panelRef} className={`panel ${role}${idle ? " is-idle" : ""}${unread ? " has-unread" : ""}${topRow ? " has-top" : ""}`}>
      <ChatHead
        role={role} agent={shownAgent} deliverable={deliverable}
        mascot={{ orb: mascot.orb, mood: mascot.mood, lookAt: mascot.lookAt }}
        attentive={attentive} stuck={stuck} headExtra={headExtra} hideRail={hideRail} topRow={topRow}
        unread={unread} sending={sending} totalProjects={totalProjects}
        memory={memory} learned={learned}
        doc={{
          pct, stationIdx, stationLabel, totalStations,
          currentDoc: docFor(currentVersion), currentVersion, restored: restoredVersion !== null,
          versions: docs.map((d, i) => ({ version: i + 1, createdAt: d.m.created_at })),
        }}
        onFocusPanel={onFocusPanel}
        onMinimise={onMinimise}
        onChangeAgent={onChangeAgent ? () => setConfirmChange(true) : undefined}
        onOpenVersion={openVersion}
        onGenerate={() => chat.send(deliverable.generatePrompt)}
        onRegenerate={() => chat.send(deliverable.regeneratePrompt)}
        onRestoreVersion={v => setRestore({ version: v, atCount: latest })}
      />

      <div className="chat-body" ref={bodyRef} onScroll={e => { setStuck(e.currentTarget.scrollTop > STUCK_AFTER_PX); rememberScroll(e.currentTarget); }}
        onClick={handleCodeCopyClick}>
        {!loaded && !loadError && (
          <div className="chat-loading" role="status">
            <span className="spinner chat-spinner" aria-hidden="true" />
            <span className="visually-hidden">Loading the conversation…</span>
          </div>
        )}

        {/* Looking like an empty chat here would be wrong: there is history,
            it just didn't arrive, and a message sent now would go out without it. */}
        {loadError && (
          <div className="msg-agent msg-error" role="alert">
            <div className="me-title">This conversation didn&apos;t load</div>
            <div className="me-detail">
              The earlier messages couldn&apos;t be fetched, so {agent.name} can&apos;t see them yet. Check your connection and try again.
            </div>
            <button className="me-retry" onClick={chat.reload}>
              <IconRefresh size={13} />Try again
            </button>
          </div>
        )}

        {loaded && (
          <div className="msg-agent">
            <div className="txt">{tr(OPENING[role])}</div>
          </div>
        )}

        {entries.map((entry, i) => (
          <ChatMessage key={entry.m.id} entry={entry}
            agentName={shownAgent.name} docTitle={DOCUMENT_NAME}
            isNew={i >= chat.historyCount && !chat.streamedIds.has(entry.m.id)}
            isLeaving={entry.m.id === leavingId}
            isLast={i === lastAssistantIdx}
            version={versionOf.get(entry.m.id) ?? 1}
            sending={sending} busy={busy}
            onRetry={chat.retry}
            onPick={pick}
            ticked={ticked} onSendTicked={sendTicked}
            onOpenDoc={title => onOpenDoc?.(buildDoc(entry.p.text, title, entry.m.created_at, versionOf.get(entry.m.id) ?? 1))}
          />
        ))}

        {sending && (
          <ChatStreaming streamText={streamText} agentName={shownAgent.name}
            docTitle={DOCUMENT_NAME} waitingLong={chat.waitingLong} />
        )}

        {loaded && role === "consultant" && onAnswerQuestionnaire && (
          <ChatQuestionnaire questionnaire={questionnaire ?? null} onSend={onAnswerQuestionnaire} />
        )}
      </div>

      {canSkip && (
        <div className="step-skip">
          <span className="step-skip-where">
            {tr("Step {i} of {n} · {label}", { i: stationIdx + 1, n: totalStations, label: stationLabel })}
          </span>
          <button className="step-skip-btn" disabled={sending} onClick={skipStation}>
            {tr("Skip this step")}<IconArrow size={12} />
          </button>
        </div>
      )}
      <ChatComposer role={role} sending={sending} canSend={loaded} projectId={project.id}
        inputRef={inputRef}
        onSend={chat.send} onStop={chat.stop} onAttentiveChange={setAttentive}
        quote={quote} onClearQuote={() => setQuoteCleared(ask?.id ?? 0)} />
      <div className="visually-hidden" role="status" aria-live="polite">{announce}</div>
      {confirmChange && onChangeAgent && (
        <ConfirmDialog
          title={`Change your ${role === "coach" ? "assistant" : "consultant"}?`}
          body={`The conversation with ${agent.name} stays saved in this project. You'll pick another ${role === "coach" ? "assistant" : "consultant"} next.`}
          confirmLabel="Change agent"
          onCancel={() => setConfirmChange(false)}
          onConfirm={() => { setConfirmChange(false); onChangeAgent(); }} />
      )}
    </section>
  );
}
