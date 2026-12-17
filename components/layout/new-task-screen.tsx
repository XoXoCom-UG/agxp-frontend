"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { getProject, createBlankProject, clearAgent, discardEmptyProjects, discardEmptyProject, type Project } from "@/lib/projects";
import { listAgents, type Agent, type AgentType } from "@/lib/agents";
import { projectCountsByAgent } from "@/lib/agent-progress";
import type { PanelSnapshot, PeerContext, RailState } from "@/lib/peer-context";
import { useChatSplit, useSplitLocked, broadcastSplit, clampShare, MIN_SHARE, MAX_SHARE } from "@/lib/chat-split";
import { rememberProject } from "@/lib/last-project";
import { useMediaQuery } from "@/lib/use-media-query";
import { describeDbError } from "@/lib/db-error";
import { AgentNav } from "@/components/layout/agent-nav";
import { AgentPickerPanel } from "@/components/layout/agent-picker-panel";
import { ProjectChatPanel, type AskRequest } from "@/components/layout/project-chat-panel";
import { SelectionAsk } from "@/components/layout/selection-ask";
import { StartWorkspace, type Activation } from "@/components/layout/prompt-pad";
import { draftDue, draftSource, DRAFT_FORMAT, type DraftState, type DraftTry } from "@/lib/method-draft";
import { requestMethodDraft } from "@/lib/start-flow";
import { saveDraft, loadDraft } from "@/lib/method-draft-store";
import { useWorkflow } from "@/lib/use-workflow";
import { workflowDeliverable, workflowDraft } from "@/lib/workflow-view";
import { answerQuestionnaire, rerunMethod } from "@/lib/workflow-client";
import { MethodsPanel } from "@/components/layout/methods-panel";
import { RightTabs, type RightView } from "@/components/layout/right-tabs";
import { ChatTour } from "@/components/layout/chat-tour";
import { deliverableFor } from "@/lib/deliverables";
import { kindFor } from "@/lib/agent-types";
import { DeliverableView, type DeliverableDoc } from "@/components/layout/deliverable-view";
import { AgentMascot } from "@/components/layout/agent-mascot";
import { TeamRail, TeamReady, TeamHeading, TeamStep } from "@/components/layout/team-setup";
import { useT } from "@/lib/language";
import { IconSwap, IconAlert, IconX, IconDoc } from "@/components/layout/agxp-icons";

/** Where the Coach is right now: beside the Consultant, or folded into the pill.
 *  Ana, 2026-09-27: the pill docks straight back — no overlay sheet in between. */
type CoachMode = "split" | "min";

/** Has the document rail changed in a way the Methods panel has to redraw? */
function sameRail(a: RailState, b: RailState): boolean {
  return a.title === b.title && a.totalStations === b.totalStations && a.stationIdx === b.stationIdx
    && a.stationLabel === b.stationLabel && a.version === b.version && a.restored === b.restored
    && a.versions.length === b.versions.length
    && a.currentDoc?.content === b.currentDoc?.content && a.currentDoc?.createdAt === b.currentDoc?.createdAt;
}

const OTHER: Record<AgentType, AgentType> = { coach: "consultant", consultant: "coach" };
const ROLES: AgentType[] = ["consultant", "coach"];
const ROLE_NAME: Record<AgentType, string> = { consultant: "Consultant", coach: "Assistant" };
/** One line under "Build your AI team" — what this seat is for. */
const SEAT_LINE: Record<AgentType, string> = {
  consultant: "Start with a Consultant. They work out what has to change.",
  coach: "Now add a Coach. They take care of the people side.",
};
/** The same breakpoint the stylesheet stacks the panels at. */
const STACKED_QUERY = "(max-width:1000px)";
/** How long the first message waits for the project's plan before it goes anyway. */
const OPENING_WAIT_MS = 45_000;

/**
 * The start screen: a narrow Coach panel beside a wide Consultant panel.
 * Each panel independently shows either the picker or the live conversation,
 * so there is no separate "setup" step and no "Enter Workspace" click.
 *
 * With no `projectId` this is a draft — nothing is written to the database
 * until the user actually picks an agent (`ensureProject`), so abandoned
 * starts don't leave empty projects behind.
 *
 * Agreed with Patryk on 2026-09-25: the two chats share one screen at equal
 * standing, and the Coach can be folded away when it is only taking up room.
 * Three states, one mounted panel — the Coach is never unmounted, so a reply
 * still streaming when you fold it away is still there when you open it.
 */
export function NewTaskScreen({ projectId }: { projectId?: string }) {
  const tr = useT();
  const { token, user, loading: authLoading } = useAuth();
  // What the data below depends on is the ACCOUNT, not the token. Supabase
  // hands out a new access token every hour and on returning to an idle tab;
  // reloading on each one raced the refresh, and a read made under a session
  // in transition comes back EMPTY under RLS, not as an error — the project
  // lost its consultant and fell back to the picker (Tudor, 2026-12-02).
  const accountId = user?.id ?? null;
  const signedIn = !!token;
  const router = useRouter();
  const [project, setProject] = useState<Project | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [projectCounts, setProjectCounts] = useState<Record<string, number>>({});
  const [loadingData, setLoadingData] = useState(true);
  /** The project or the agent list could not be read. Carrying on with empty
   *  data would show "no agents" and, worse, create a fresh project on the
   *  first pick instead of reopening this one — so the screen stops here. */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Bumped by Retry to run the load effect again. */
  const [loadAttempt, setLoadAttempt] = useState(0);
  /** Dropping an agent failed; the panel still shows the old one. */
  const [changeError, setChangeError] = useState<{ role: AgentType; message: string } | null>(null);
  /** The stylesheet stacks the panels below 1000px. What counts as "the
   *  conversation you are looking at" depends on it, so JS has to know too. */
  const stacked = useMediaQuery(STACKED_QUERY);
  /** Side by side, both panels are on screen; number-key shortcuts go to the
   *  one the user last clicked or tabbed into. */
  const [lastPanel, setLastPanel] = useState<AgentType>("consultant");
  const uid = useId();
  const tabRefs = useRef<Partial<Record<AgentType, HTMLButtonElement | null>>>({});
  /** The document being read right now, opened from the chat or the rail. */
  const [openDoc, setOpenDoc] = useState<DeliverableDoc | null>(null);
  // Below ~1000px both panels don't fit side by side, so one is on screen at a
  // time. `unseen` marks the hidden one when its agent answers — otherwise you
  // lose half the conversation without noticing.
  const [pane, setPane] = useState<AgentType>("consultant");
  const [unseen, setUnseen] = useState<Record<AgentType, boolean>>({ coach: false, consultant: false });
  /** Gates the live chat behind one Start button instead of the panel jumping
   *  into the conversation the moment an agent is picked (Patryk, 2026-09-11;
   *  built this way in Ana's repo). */
  const [started, setStarted] = useState(false);
  /** The Prompt Pad's text, until the Consultant has sent it as the first message. */
  const [opening, setOpening] = useState<string | null>(null);
  /** The same text while the project's methods are still being chosen: sent once the plan exists. */
  const [pendingOpening, setPendingOpening] = useState<{ text: string; at: number } | null>(null);
  // The first method draft: written in the background from the pad's text, shown
  // in the Cockpit, and kept in this browser for the project it started.
  const [draft, setDraft] = useState<DraftState | null>(null);
  /** Manual override of the split: give the Coach the room instead. The two
   *  panels stay where they are — only the widths trade (Ana, 2026-09-27). */
  const [swapped, setSwapped] = useState(false);
  const [coachMode, setCoachMode] = useState<CoachMode>("split");
  /** What the right-hand side shows. Methods first: a newcomer who meets a
   *  Consultant AND a Coach is asked to understand two agents before doing
   *  anything (Patryk, 2026-10-09). The Coach stays mounted behind its tab, so
   *  a reply still streaming is there when you open it. */
  const [rightView, setRightView] = useState<RightView>("methods");
  /** The Coach is coming back from the pill: its slot eases in instead of
   *  appearing in one frame. Only then — not on first load. */
  const [unfolding, setUnfolding] = useState(false);
  /** The saved preference, shared with the Settings sheet through the store.
   *  While the seam is being dragged, `live` takes over so the panels follow
   *  the pointer without writing to storage on every frame. */
  const savedShare = useChatSplit();
  /** Locked in Settings: the ratio is still a preference, the seam just isn't
   *  a handle any more. Asked for because the drag fires on the way to the
   *  swap button (Ana, 2026-09-28). */
  const splitLocked = useSplitLocked();
  const [live, setLive] = useState<number | null>(null);
  /** The same value, readable from the pointerup handler without going
   *  through a state updater — broadcasting from inside one updated the
   *  Settings subscriber while this screen was still rendering. */
  const liveRef = useRef<number | null>(null);
  const leadShare = live ?? savedShare;
  const dragging = live !== null;
  const wsRef = useRef<HTMLElement>(null);
  // What each panel is saying about itself. This screen is the only place that
  // can see both conversations, so it is where one is handed to the other.
  const [snaps, setSnaps] = useState<Partial<Record<AgentType, PanelSnapshot>>>({});
  /** Text selected on screen and handed to the Assistant (components/layout/selection-ask.tsx). */
  const [ask, setAsk] = useState<AskRequest | null>(null);
  const askSeq = useRef(0);

  function swapSides() { setSwapped(v => !v); }
  /**
   * Dragging the seam. The ratio is worked out from where the pointer is in
   * the row rather than from a delta, so it can't drift after a few drags,
   * and it is written to storage once on release instead of on every frame.
   */
  const endDrag = useRef<(() => void) | null>(null);
  // A drag interrupted by an unmount would otherwise leave two window
  // listeners resizing a panel that no longer exists.
  useEffect(() => () => endDrag.current?.(), []);

  function startDrag(e: React.PointerEvent<HTMLElement>) {
    if (splitLocked) return;
    const box = wsRef.current?.getBoundingClientRect();
    if (!box) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      // The Consultant is always on the left. When the Coach leads, the lead
      // panel is the right one, so the ratio is taken from the other side.
      const leftFrac = Math.min(0.92, Math.max(0.08, (ev.clientX - box.left) / Math.max(1, box.width)));
      const next = clampShare(coachLeads ? (1 - leftFrac) / leftFrac : leftFrac / (1 - leftFrac));
      liveRef.current = next;
      setLive(next);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      // pointercancel fires when the gesture is taken over (a touch turning
      // into a scroll, the tab losing focus). Without it the listeners stay
      // on and the panels keep resizing on every later mouse move.
      window.removeEventListener("pointercancel", stop);
      endDrag.current = null;
      const v = liveRef.current;
      liveRef.current = null;
      setLive(null);
      if (v !== null) broadcastSplit(v);
    };
    endDrag.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  /** The seam is a control, so it works from the keyboard too. */
  function nudgeSplit(step: number) {
    if (splitLocked) return;
    // Arrow right widens the left panel, whichever one is leading.
    const next = clampShare(leadShare + (coachLeads ? -step : step));
    broadcastSplit(next);
  }

  /** Home and End jump to the ends of the range. Home is the narrowest the
   *  left panel gets, so which end of the share that is depends on who leads. */
  function splitToEdge(edge: "start" | "end") {
    if (splitLocked) return;
    const leftNarrow = coachLeads ? MAX_SHARE : MIN_SHARE;
    const leftWide = coachLeads ? MIN_SHARE : MAX_SHARE;
    broadcastSplit(edge === "start" ? leftNarrow : leftWide);
  }

  /** The left (Consultant) panel's width in percent, for the separator's value. */
  function leftPercent(s: number): number {
    return Math.round(((coachLeads ? 1 : s) / (s + 1)) * 100);
  }

  const creating = useRef<Promise<Project> | null>(null);

  /*
   * No empty projects. Picking an agent creates the row (assignAgent needs
   * one), so a start that is abandoned before the first message would stay in
   * the history and count against the plan. Two sweeps, both through
   * migration 0013's functions, which the database limits to the caller's own
   * rows and to projects with no message in them:
   *   - on arrival: older empty ones left by earlier visits, other than this;
   *   - on leaving: this one, if nothing was ever written to it.
   * Best effort — a tab that is simply closed gets neither, and the next
   * visit or the history page does the first.
   */
  const projectRef = useRef<Project | null>(null);
  useEffect(() => { projectRef.current = project; }, [project]);
  useEffect(() => {
    if (!signedIn) return;
    discardEmptyProjects(projectId ?? null).catch(() => {});
  }, [signedIn, accountId, projectId]);
  useEffect(() => () => {
    const id = projectRef.current?.id;
    if (id) discardEmptyProject(id).catch(() => {});
  }, []);

  function showPane(role: AgentType) {
    setPane(role);
    setUnseen(u => (u[role] ? { ...u, [role]: false } : u));
    // A folded Coach has no slot on screen, so picking its tab would leave
    // the stacked layout blank.
    if (role === "coach" && coachMode === "min") { setUnfolding(true); setCoachMode("split"); }
  }

  /** Arrow keys move between the two tabs, the way a tablist is expected to. */
  function onTabKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const i = ROLES.indexOf(pane);
    const next = e.key === "ArrowRight" ? ROLES[(i + 1) % ROLES.length]
      : e.key === "ArrowLeft" ? ROLES[(i - 1 + ROLES.length) % ROLES.length]
      : e.key === "Home" ? ROLES[0]
      : e.key === "End" ? ROLES[ROLES.length - 1]
      : null;
    if (!next) return;
    e.preventDefault();
    showPane(next);
    tabRefs.current[next]?.focus();
  }

  /** The lead of the split: the wide one, or the Consultant when the Coach is folded. */
  const leadRole: AgentType = coachMode !== "split" ? "consultant" : swapped ? "coach" : "consultant";
  /** Which conversation the user is actually looking at right now. Stacked,
   *  that is the tab on screen — the split's lead means nothing there. */
  const coachOnScreen = rightView === "coach";
  const viewedRole: AgentType | null = stacked
    // On the right-hand tab but looking at Methods: neither conversation.
    ? (pane === "coach" && !coachOnScreen ? null : pane)
    : (leadRole === "coach" && !coachOnScreen ? "consultant" : leadRole);
  /** Where number-key shortcuts go. Stacked: the visible pane. Side by side:
   *  the panel last touched, unless the Coach is folded away. */
  const keyboardRole: AgentType | null = stacked
    ? viewedRole
    : coachMode === "split" ? (lastPanel === "coach" && !coachOnScreen ? "consultant" : lastPanel) : "consultant";
  /** Before Start, a chosen Consultant hands the room to the empty Coach seat
   *  — that is the screen asking you to finish the pair. */
  const coachLeads = coachMode === "split"
    && (swapped || (!started && !!project?.consultant_agent_id && !project?.coach_agent_id));

  /** The tabs on the right-hand side. Opening the Coach clears its unread mark;
   *  leaving it hands the number keys back to the Consultant. */
  function switchRight(view: RightView) {
    setRightView(view);
    if (view === "coach") {
      setUnseen(u => (u.coach ? { ...u, coach: false } : u));
      setLastPanel("coach");
    } else if (lastPanel === "coach") {
      setLastPanel("consultant");
    }
  }

  /** Hands a panel the room and clears its unread mark. */
  function focusPanel(role: AgentType) {
    if (role === "coach") setRightView("coach");
    setUnseen(u => (u[role] ? { ...u, [role]: false } : u));
    setLastPanel(role);
    // Stacked, "the room" is the screen itself: switch to that tab. Swapping
    // the split there would change nothing visible and surprise the user
    // the next time the window is wide.
    if (stacked) setPane(role);
    if (role === "coach" && coachMode === "min") { setUnfolding(true); setCoachMode("split"); return; }
    if (!stacked && role !== leadRole && coachMode === "split") swapSides();
  }

  // The panel calls onActivity from the end of a stream, through the closure
  // it had when the message was sent. Read from a ref so switching tabs while
  // the answer streams still counts against where you are looking now.
  const viewedRef = useRef<AgentType | null>(viewedRole);
  useEffect(() => { viewedRef.current = viewedRole; }, [viewedRole]);

  function noteActivity(role: AgentType) {
    // Unread means "answered somewhere you weren't looking": the stacked tab
    // you're not on, the narrow half of the split, or the folded-away Coach.
    setUnseen(u => (role === viewedRef.current || u[role] ? u : { ...u, [role]: true }));
  }

  // Stable so the panels' publish effect isn't re-armed on every render.
  const handleSnapshot = useCallback((role: AgentType, s: PanelSnapshot) => {
    setSnaps(prev => {
      const old = prev[role];
        if (old && old.name === s.name && old.transcript === s.transcript
        && old.lastLine === s.lastLine && old.busy === s.busy && old.loaded === s.loaded
        && old.agentTurns === s.agentTurns && old.docCount === s.docCount
        && old.pct === s.pct && old.station?.index === s.station?.index
        && old.station?.total === s.station?.total && old.station?.label === s.station?.label
        && old.controls === s.controls && old.methods === s.methods && old.refinedCount === s.refinedCount && sameRail(old.rail, s.rail)) return prev;
      return { ...prev, [role]: s };
    });
  }, []);

  useEffect(() => { if (!authLoading && !token) router.replace("/login"); }, [token, authLoading, router]);

  // The bar's way back, written from the only screen that knows which project
  // is open. Named projects only — "New Project" as a button label tells the
  // user nothing about where it goes.
  useEffect(() => {
    if (project?.id) rememberProject({ id: project.id, name: project.name, category: project.category });
  }, [project?.id, project?.name, project?.category]);

  // The method draft belongs to the project it started: kept once it is written,
  // and read back when that project is opened again.
  useEffect(() => {
    if (project?.id && project.consultant_agent_id && draft?.status === "ready") saveDraft(project.id, draft);
  }, [project?.id, project?.consultant_agent_id, draft]);
  useEffect(() => {
    // Only when a project is opened: a draft being written must not be replaced.
    // Browser storage is read here, after mount, so the server render stays the same.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (project?.id && !draft) setDraft(loadDraft(project.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  /*
   * The draft from the conversation (Ana, 2026-12-04: the generated document
   * belongs under the methods in every project). A project opened from the
   * history, or in another browser, has no draft from its Run, and a Run whose
   * draft failed has none either — so it is written from the conversation, the
   * first prompt included — and every few answers it is written again,
   * so the document grows with them. The one on screen stays until the new one
   * lands; a failure keeps it and tries again only after the next answer.
   */
  /*
   * The project's workflow (2026-12-11): plan and methods run as
   * jobs on the server; this follows them live (Supabase Realtime). A project
   * from before has none (null) and keeps the document written here, below.
   */
  const workflow = useWorkflow(project?.id);

  /*
   * The pad's text goes to the consultant once its plan exists, so the first
   * answer already knows the chosen methods — but never later than
   * OPENING_WAIT_MS: the chat does not wait for the analysis.
   */
  useEffect(() => {
    if (!pendingOpening) return;
    const ready = workflow === null || (workflow !== undefined && workflow.status !== "planning");
    const wait = Math.max(0, OPENING_WAIT_MS - (Date.now() - pendingOpening.at));
    const send = () => { setOpening(pendingOpening.text); setPendingOpening(null); };
    if (ready) { send(); return; }
    const t = window.setTimeout(send, wait);
    return () => window.clearTimeout(t);
  }, [pendingOpening, workflow]);

  const draftTry = useRef<DraftTry | null>(null);
  const consultantSnap = snaps.consultant;
  const draftKind = (() => {
    const a = agents.find(x => x.id === project?.consultant_agent_id);
    return a ? kindFor(a) : null;
  })();
  useEffect(() => {
    const s = consultantSnap;
    // A workflow project's document is its methods' results, written on the
    // server; until it is known whether there is one, nothing is written here.
    if (workflow !== null) return;
    // From the first prompt on: the transcript has it as soon as Start sent it,
    // and the draft is its own small request, so it need not wait for the answer.
    if (!started || !draftKind || !s?.loaded || !s.transcript) return;
    const refined = s.refinedCount ?? 0;
    if (!draftDue(draft, draftKind, s.agentTurns, refined, draftTry.current)) return;
    const basis = s.agentTurns;
    draftTry.current = { answers: basis, refined };
    const kind = draftKind;
    setDraft(d => (d && d.kind === kind && d.drafts.length ? { ...d, updating: true } : { kind, status: "pending", drafts: [], skipped: d?.kind === kind ? d.skipped : undefined }));
    // A first write shows its sections as they come; a rewrite keeps the old ones until it is done.
    const first = !(draft && draft.kind === kind && draft.drafts.length);
    requestMethodDraft(draftSource(s.transcript), kind,
      first ? partial => setDraft(d => (d && d.kind !== kind ? d : { kind, status: "pending", drafts: partial, skipped: d?.skipped })) : undefined)
      .then(drafts => setDraft(d => (d && d.kind !== kind ? d : { kind, status: "ready", drafts, basis, refinedBasis: refined, skipped: d?.skipped, format: DRAFT_FORMAT })))
      .catch(() => setDraft(d => (d && d.kind === kind && d.drafts.length ? { ...d, updating: false } : { kind, status: "failed", drafts: [] })));
  }, [started, draftKind, consultantSnap, draft, workflow]);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    Promise.all([
      projectId ? getProject(projectId) : Promise.resolve(null),
      listAgents(),
      projectCountsByAgent().catch(() => ({} as Record<string, number>)),
    ])
      .then(([p, a, counts]) => {
        if (!alive) return;
        setProject(p); setProjectCounts(counts);
        // A list that comes back empty where there was one is a read that
        // went out without a session, not a team that vanished: keep what is on screen.
        setAgents(prev => (a.length === 0 && prev.length > 0 ? prev : a));
        // Opened from Project History with both agents already on it — the
        // Start gate guards a fresh selection, not a return visit.
        if (p?.coach_agent_id && p?.consultant_agent_id) setStarted(true);
      })
      .catch(e => { if (alive) setLoadError(describeDbError(e, "Loading this task")); })
      .finally(() => { if (alive) setLoadingData(false); });
    return () => { alive = false; };
  }, [signedIn, accountId, projectId, loadAttempt]);

  function retryLoad() {
    setLoadError(null);
    setLoadingData(true);
    setLoadAttempt(n => n + 1);
  }

  // An agent that just joined a project may have crossed a level threshold —
  // refresh the counts so the Steckbrief shows it right away.
  function handleAssigned(p: Project) {
    setProject(p);
    projectCountsByAgent().then(setProjectCounts).catch(() => {});
  }

  // Creates the row on first real use and points the URL at it without
  // remounting this screen (a router.push here would throw away panel state).
  async function ensureProject(): Promise<Project> {
    if (project) return project;
    if (!creating.current) {
      creating.current = createBlankProject().then(p => {
        setProject(p);
        window.history.replaceState(null, "", `/dashboard/project/${p.id}`);
        return p;
      }, e => {
        // A failed attempt must not be the answer forever: kept, every Retry
        // and every later pick got the same rejection back without asking
        // the database again, and the buttons simply did nothing.
        creating.current = null;
        throw e;
      });
    }
    return creating.current;
  }

  /**
   * The Prompt Pad's Start (2026-12-11): the server has already made the
   * project, its consultant and assistant, and queued the planning. Here the
   * workspace opens on it at once — the methods arrive as they are written —
   * and the pad's text becomes the first message.
   */
  async function handleActivate({ prompt, projectId: id }: Activation) {
    const [p, a] = await Promise.all([getProject(id), listAgents()]);
    if (!p) throw new Error("The project could not be opened. Try again.");
    setAgents(prev => (a.length === 0 && prev.length > 0 ? prev : a));
    setProject(p);
    window.history.replaceState(null, "", `/dashboard/project/${p.id}`);
    handleAssigned(p);
    setPendingOpening({ text: prompt, at: Date.now() });
    setStarted(true);
  }

  /** Drops the assignment so the panel falls back to its picker. */
  async function changeAgent(role: AgentType) {
    if (!project) return;
    setChangeError(null);
    try {
      setProject(await clearAgent(project.id, role));
    } catch (e) {
      // Nothing changed on the server, so the panel is right to keep showing
      // the old agent — it just has to say why the click did nothing.
      setChangeError({ role, message: describeDbError(e, `Changing the ${ROLE_NAME[role]}`) });
    }
  }

  /**
   * "Explain" / "Ask Assistant" on a selection: the Assistant comes on screen
   * — its tab, unfolded, or its pane when stacked — without taking the wide
   * side from the consultant, and gets the text.
   */
  function askAssistant(mode: AskRequest["mode"], text: string) {
    setAsk({ id: ++askSeq.current, mode, text });
    if (coachMode === "min") { setUnfolding(true); setCoachMode("split"); }
    switchRight("coach");
    setUnseen(u => (u.coach ? { ...u, coach: false } : u));
    if (stacked) setPane("coach");
  }

  /** What the agent on the other side of the screen has been told so far. */
  function peerFor(role: AgentType): PeerContext | undefined {
    const other = OTHER[role];
    const s = snaps[other];
    if (!s?.transcript) return undefined;
    return { role: other, name: s.name, transcript: s.transcript, turns: s.agentTurns, docs: s.docCount };
  }

  /** Methods or Coach, drawn inside whichever panel the right-hand side shows. */
  const sideTabs = (
    <RightTabs view={rightView} onChange={switchRight} coachUnseen={unseen.coach && rightView !== "coach"} />
  );

  function panelFor(role: AgentType) {
    const assignedId = role === "coach" ? project?.coach_agent_id : project?.consultant_agent_id;
    const assigned = agents.find(a => a.id === assignedId) ?? null;

    if (project && assigned && started) {
      return (
        <ProjectChatPanel key={role} project={project} role={role} agent={assigned}
          projectCount={projectCounts[assigned.id] ?? 0}
          peer={peerFor(role)}
          peerLoaded={snaps[OTHER[role]]?.loaded === true}
          idle={role !== viewedRole}
          keyboardActive={role === keyboardRole}
          unread={unseen[role]}
          onSnapshot={s => handleSnapshot(role, s)}
          onFocusPanel={() => focusPanel(role)}
          onMinimise={role === "coach" && coachMode === "split" ? () => {
            setUnfolding(false); setCoachMode("min");
            // Stacked, the Coach tab would otherwise point at nothing.
            if (stacked) showPane("consultant");
          } : undefined}
          headExtra={role === "consultant" && foldedSide ? sidePills() : undefined}
          topRow={role === "coach" ? sideTabs : undefined}
          openingMessage={role === "consultant" && opening ? opening : undefined}
          questionnaire={role === "consultant" ? workflow?.questionnaire ?? null : null}
          questionnaireWriting={!!workflow && (workflow.methods.length === 0 || workflow.methods.some(m => !["completed", "preliminary", "failed"].includes(m.status)))}
          questionnaireClosed={!!workflow && workflow.methods.length > 0 && workflow.methods.every(m => ["completed", "preliminary", "failed"].includes(m.status))}
          onAnswerQuestionnaire={role === "consultant" && workflow && project ? (round, answers) => answerQuestionnaire(project.id, round, answers) : undefined}
          onOpeningSent={role === "consultant" ? () => setOpening(null) : undefined}
          ask={role === "coach" ? ask : undefined}
          // The document card moves to the Methods panel while that is on
          // screen. It comes back here once the side is folded away — and
          // when stacked, where the side is a tab, not a neighbour.
          // The Assistant writes no document, so it has no document pill at all.
          // No document pill in the chat head (Ana, 2026-12-11): the document is the Methods panel.
          hideRail
          onActivity={() => noteActivity(role)}
          onOpenDoc={setOpenDoc}
          onChangeAgent={() => changeAgent(role)}
          onProjectNamed={name => setProject(p => p && { ...p, name })} />
      );
    }
    return (
      <AgentPickerPanel key={role} role={role} project={project} agents={agents}
        ensureProject={ensureProject}
        projectCounts={projectCounts}
        assignedAgent={assigned}
        onChangeAgent={assigned ? () => changeAgent(role) : undefined}
        onAssigned={handleAssigned}
        onAgentCreated={a => setAgents(prev => [...prev, a])}
        topExtra={role === "coach" ? sideTabs : undefined} />
    );
  }

  /** How the row is divided. The lead conversation gets the room; before
   *  Start, a chosen Consultant hands it to the empty Coach seat — that is
   *  the screen asking you to finish the pair. */
  function share(role: AgentType): number {
    if (coachMode !== "split") return role === "consultant" ? 1 : 0;
    return coachLeads ? (role === "consultant" ? 1 : leadShare) : (role === "consultant" ? leadShare : 1);
  }

  const coachAgent = agents.find(a => a.id === project?.coach_agent_id) ?? null;
  const consultantAgent = agents.find(a => a.id === project?.consultant_agent_id) ?? null;
  const coachSnap = snaps.coach;
  /** The pill only makes sense once there is a Coach with something to say. */
  const foldedSide = coachMode !== "split" && started;
  /** Is the Consultant a live chat, with a head the pill can sit in? */
  const consultantChatting = !!project?.consultant_agent_id && started
    && agents.some(a => a.id === project?.consultant_agent_id);

  /** Brings the folded side back, on the view you pick — Methods or the Coach. */
  function openSide(view: RightView) {
    setUnfolding(true);
    setCoachMode("split");
    switchRight(view);
  }

  /**
   * Folded away, the right-hand side is two small glass buttons at the far end
   * of the Consultant's head, next to the document button (Ana, 2026-10-15):
   * whichever one was showing, both are one click away. Nothing over the
   * conversation or the answer buttons.
   */
  function sidePills(floating = false) {
    const name = coachAgent?.name ?? tr("the Assistant");
    return (
      <div className={`side-pills${floating ? " is-floating" : ""}`}>
        <button className="side-pill" onClick={() => openSide("methods")}
          aria-label={tr("Open the methods beside the Consultant")}>
          <IconDoc size={13} />{tr("Methods")}
        </button>
        {coachAgent && (
          <button className={`side-pill${unseen.coach ? " raised" : ""}`} onClick={() => focusPanel("coach")}
            aria-label={`${unseen.coach ? tr("{name} has something to add.", { name }) + " " : ""}${tr("Open {name} beside the Consultant", { name })}`}>
            <AgentMascot role="coach" state={coachSnap?.busy ? "thinking" : "idle"} size={20} agentId={coachAgent.id} />
            {tr("Assistant")}
            {unseen.coach && <span className="cp-dot" aria-hidden="true" />}
          </button>
        )}
      </div>
    );
  }

  if (authLoading || !token || loadingData) return (
    <div className="app is-loading" role="status">
      <span className="spinner spinner-lg" aria-hidden="true" />
      <span className="visually-hidden">{tr("Loading…")}</span>
    </div>
  );

  if (loadError) return (
    <div className="app">
      <AgentNav />
      <main className="view-root view-enter" id="main-content" tabIndex={-1}>
        <h1 className="visually-hidden">{tr("New task")}</h1>
        <div className="inline-error is-page" role="alert">
          <IconAlert size={16} />
          <div className="ie-text">
            <p className="ie-title">{tr("This task could not be loaded.")}</p>
            <p className="ie-detail">{tr(loadError)}</p>
          </div>
          <button className="btn btn-ghost" onClick={retryLoad}>{tr("Retry")}</button>
        </div>
      </main>
    </div>
  );

  const setupConsultant = agents.find(a => a.id === project?.consultant_agent_id) ?? null;
  const setupCoach = agents.find(a => a.id === project?.coach_agent_id) ?? null;
  /** The seat the picker is filling: the Consultant first, then the Coach. */
  const setupRole: AgentType = setupConsultant ? "coach" : "consultant";

  const pctNow = leftPercent(leadShare);
  const pctEdges = [leftPercent(MIN_SHARE), leftPercent(MAX_SHARE)];
  const tabId = (role: AgentType) => `${uid}-tab-${role}`;
  const panelId = (role: AgentType) => `${uid}-panel-${role}`;
  /** Stacked, each slot is the tabpanel of its switcher tab. Side by side
   *  the tabs are hidden, so the slots are plain regions of the page. */
  const slotProps = (role: AgentType) => ({
    id: panelId(role),
    ...(stacked ? { role: "tabpanel" as const, "aria-labelledby": tabId(role) } : {}),
    onPointerDown: () => setLastPanel(role),
    onFocus: () => setLastPanel(role),
  });

  return (
    <div className="app">
      <AgentNav started={started} projectName={project?.name} projectCategory={project?.category} />
      {/* First chat only: who is who, where to write (lib/tour.ts, chat walk). */}
      {started && consultantChatting && <ChatTour />}
      <SelectionAsk enabled={started && !!coachAgent} onAsk={askAssistant} />
      {/* No page title and no description: clicking "New Task" should show the
          two agents and nothing else (Patryk, 2026-09-11 — "wenn es so clean
          ist, weiß der User sofort, was als nächstes zu tun ist"). */}
      <div className="view-root view-enter">
        {/* Only shown once the layout stacks (CSS) — both panels stay mounted,
            so switching never loses a conversation or a half-typed message.
            Roving tabindex: Tab lands on the selected tab, arrows move. */}
        {started && <div className="pane-switch" role="tablist" aria-label={tr("Choose panel")} onKeyDown={onTabKey}>
          {ROLES.map(role => {
            const id = role === "coach" ? project?.coach_agent_id : project?.consultant_agent_id;
            const name = agents.find(a => a.id === id)?.name;
            return (
              <button key={role} role="tab" id={tabId(role)} aria-selected={pane === role}
                aria-controls={panelId(role)} tabIndex={pane === role ? 0 : -1}
                ref={el => { tabRefs.current[role] = el; }}
                className={`ps-tab ${pane === role ? "on" : ""}`} onClick={() => showPane(role)}>
                <span className={`role-dot ${role}`} aria-hidden="true" />
                {role === "coach" && rightView === "methods" ? tr("Methods") : tr(ROLE_NAME[role])}
                {/* The role alone (Ana, 2026-12-11): "Assistant", not "Assistant · Agile Coach / Scrum Master". */}
                {role === "consultant" && name && name !== tr(ROLE_NAME[role]) && name !== ROLE_NAME[role] && <span className="who">{name}</span>}
                {unseen[role] && <><span className="ps-dot" aria-hidden="true" /><span className="visually-hidden">{tr(", new reply")}</span></>}
              </button>
            );
          })}
        </div>}

        {changeError && (
          <div className="inline-error" role="alert">
            <IconAlert size={14} />
            <p className="ie-detail">{tr(changeError.message)}</p>
            <button className="btn btn-ghost" onClick={() => changeAgent(changeError.role)}>{tr("Retry")}</button>
            <button className="icon-btn" aria-label={tr("Dismiss")} onClick={() => setChangeError(null)}><IconX size={12} /></button>
          </div>
        )}

        {/* Before Start: one big picker on the left that fills the seats in
            order — Consultant, then Coach — and a thin glass rail on the
            right where the seats fill up (Ana, 2026-10-05). Nothing here is a
            live chat yet, so trading the split for this costs no state. */}
        {!started && !setupConsultant ? (
          /* The start screen (meeting 2026-11-27): the landing on the left —
             one question, one empty field, three buttons and Run — and the
             Cockpit on the right, larger, guiding until the first prompt. */
          <StartWorkspace onActivate={handleActivate} />
        ) : !started ? (
          <main id="main-content" tabIndex={-1} className="workspace setup">
            <h1 className="visually-hidden">{project?.name && project.name !== "New Project" ? project.name : tr("New task")}</h1>
            <div className="slot setup-slot">
              {setupConsultant && setupCoach ? (
                <TeamReady consultant={setupConsultant} coach={setupCoach} projectCounts={projectCounts} onStart={() => setStarted(true)} />
              ) : (
                <AgentPickerPanel key={setupRole} role={setupRole} project={project} agents={agents}
                  ensureProject={ensureProject}
                  projectCounts={projectCounts}
                  onAssigned={handleAssigned}
                  onAgentCreated={a => setAgents(prev => [...prev, a])}
                  intro={<>
                    <TeamStep role={setupRole} />
                    <TeamHeading />
                    <p className="team-sub">{tr(SEAT_LINE[setupRole])}</p>
                  </>} />
              )}
            </div>
            <TeamRail agents={{ consultant: setupConsultant, coach: setupCoach }} onChange={changeAgent} onStart={() => setStarted(true)} />
          </main>
        ) : (
        /* Consultant leads (left, wide) — Coach supports (right). Each panel
           sits in a slot that owns the split, so the Coach can fold away
           without ever leaving the tree and remounting. The skip link lands
           here, past the header and the switcher. */
        <main ref={wsRef} id="main-content" tabIndex={-1}
          className={`workspace${dragging ? " resizing" : ""}`}
          data-active={pane} data-coach={coachMode}
          data-pill={foldedSide && coachMode === "min" && !consultantChatting ? "float" : undefined}>
          {/* The screen has no visible title — Patryk wanted it clean — but a
              screen reader still needs to know where it is. */}
          <h1 className="visually-hidden">{project?.name && project.name !== "New Project" ? project.name : tr("New task")}</h1>
          <div className="slot" data-role="consultant" data-tour="panel-consultant" style={{ flexGrow: share("consultant") }} {...slotProps("consultant")}>
            {panelFor("consultant")}
          </div>

          {coachMode === "split" && (
            /* The seam does two jobs: drag it to resize, press the button in
               the middle to hand the room to the other conversation. One
               strip, because two controls on a 16px gap is a coin toss.
               The separator is an empty layer under the strip rather than
               the strip itself: a separator's children are presentational,
               so a button inside one would vanish for screen readers. */
            <div className={`seam${dragging ? " dragging" : ""}${splitLocked ? " locked" : ""}`} onPointerDown={startDrag}>
              {/* Locked, it is no longer a slider: aria-disabled and out of
                  the tab order, because a separator you can focus but cannot
                  move is worse than one you cannot reach. */}
              <div className="seam-handle"
                role="separator" aria-orientation="vertical" tabIndex={splitLocked ? -1 : 0}
                aria-disabled={splitLocked || undefined}
                aria-label={splitLocked ? tr("Conversation width, locked in Settings") : tr("Resize the conversations")}
                aria-valuenow={pctNow}
                aria-valuemin={Math.min(...pctEdges)} aria-valuemax={Math.max(...pctEdges)}
                aria-valuetext={`Consultant ${pctNow}%, Coach ${100 - pctNow}%`}
                onKeyDown={e => {
                  if (e.key === "ArrowLeft") { e.preventDefault(); nudgeSplit(-0.25); }
                  else if (e.key === "ArrowRight") { e.preventDefault(); nudgeSplit(0.25); }
                  else if (e.key === "Home") { e.preventDefault(); splitToEdge("start"); }
                  else if (e.key === "End") { e.preventDefault(); splitToEdge("end"); }
                }} />
              <span className="seam-rail" aria-hidden="true" />
              <button className={`swap-panels${swapped ? " flipped" : ""}`}
                onPointerDown={e => e.stopPropagation()} onClick={swapSides}
                data-tooltip={swapped ? tr("Give the Consultant more room") : rightView === "coach" ? tr("Give the Assistant more room") : tr("Give the methods more room")}
                aria-label={swapped ? tr("Give the Consultant more room") : rightView === "coach" ? tr("Give the Assistant more room") : tr("Give the methods more room")}>
                <IconSwap size={13} />
              </button>
              <span className="seam-rail" aria-hidden="true" />
            </div>
          )}

          {/* Folded away it is `display:none`, which already takes it out of
              the tab order and the accessibility tree — but it stays mounted,
              so a reply still streaming into it survives the fold. */}
          <div className={`slot coach-slot ${coachMode}${unfolding ? " unfolding" : ""}`} data-role="coach"
            data-view={rightView} style={{ flexGrow: share("coach") }} {...slotProps("coach")}>
            <MethodsPanel
              tabs={sideTabs}
              deliverable={workflow ? workflowDeliverable(workflow) : deliverableFor("consultant", consultantAgent ? kindFor(consultantAgent) : null)}
              draft={workflow
                ? { ...workflowDraft(workflow, tr("Preliminary")), skipped: draft?.kind === "workflow" ? draft.skipped : undefined }
                : draft && consultantAgent && draft.kind === kindFor(consultantAgent) ? draft : null}
              workflow={workflow}
              onRerun={workflow && project ? methodId => rerunMethod(project.id, methodId) : undefined}
              snap={snaps.consultant}
              onSkip={(label, on) => setDraft(d => {
                // Kept with the document, so a rewrite and the next visit both remember it.
                const kind = workflow ? "workflow" : consultantAgent ? kindFor(consultantAgent) : d?.kind;
                if (!kind) return d;
                const base: DraftState = d && d.kind === kind ? d : { kind, status: "failed", drafts: [] };
                const now = new Set(base.skipped ?? []);
                if (on) now.add(label); else now.delete(label);
                return { ...base, skipped: [...now] };
              })}
              onRetry={workflow ? undefined : () => { draftTry.current = null; setDraft(d => (d ? { ...d, status: "failed", drafts: [], updating: false, format: undefined } : null)); }}
              onOpenDoc={setOpenDoc}
              onMinimise={() => { setUnfolding(false); setCoachMode("min"); }} />
            {panelFor("coach")}
          </div>

          {/* Only when the Consultant has no chat head to hold it (its agent
              was changed mid-project): then the pill floats in the corner. */}
          {foldedSide && coachMode === "min" && !consultantChatting && sidePills(true)}
        </main>
        )}

      </div>

      {openDoc && <DeliverableView doc={openDoc} onClose={() => setOpenDoc(null)} />}
    </div>
  );
}
