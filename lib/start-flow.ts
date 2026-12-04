import { createClient } from "@/lib/supabase";
import { listAllMethods, createAgent, setAgentArchived, type Agent } from "@/lib/agents";
import { assignAgent, type Project } from "@/lib/projects";
import { TYPE_CATALOG, kindFor, type TypeTemplate } from "@/lib/agent-types";
import type { StartPlan } from "@/lib/start-plan";
import { parseDocumentDraft, type MethodDraft } from "@/lib/method-draft";
import { deliverableFor } from "@/lib/deliverables";

/**
 * The client half of the Prompt Pad (meeting 2026-11-20): ask the server which
 * consultant fits, then put the team into the project — the consultant the
 * user already has for that type, or a new one, and an Assistant beside it.
 * Nobody picks from a list; nobody names anything.
 */

export class StartError extends Error {}

/** What the server says the project needs. Throws a StartError with words for the person. */
export async function requestStartPlan(prompt: string): Promise<StartPlan> {
  const { data } = await createClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new StartError("Your session has expired. Sign in again.");
  let res: Response;
  try {
    res = await fetch("/api/agent/start", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ prompt }),
    });
  } catch {
    throw new StartError("The connection failed. Check your internet and try again.");
  }
  const json = await res.json().catch(() => null) as (Partial<StartPlan> & { error?: string }) | null;
  if (!res.ok) throw new StartError(json?.error || "Choosing a consultant failed. Try again.");
  if (!json?.kind || !Array.isArray(json.methods)) throw new StartError("Choosing a consultant failed. Try again.");
  return { kind: json.kind, reason: json.reason ?? "", methods: json.methods };
}

/**
 * The document, written from the pad's text or the conversation, streamed
 * (2026-12-04): `onSections` gets the sections finished so far while it is
 * being written — the one still arriving is held back, so a half-written
 * table never flashes — and the promise ends with all of them. Throws a
 * StartError with words for the person when nothing usable came back.
 */
export async function requestMethodDraft(prompt: string, kind: string, onSections?: (drafts: MethodDraft[]) => void): Promise<MethodDraft[]> {
  const { data } = await createClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new StartError("Your session has expired. Sign in again.");
  const res = await fetch("/api/agent/draft", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ prompt, kind }),
  }).catch(() => null);
  if (!res) throw new StartError("The connection failed. Check your internet and try again.");
  if (!res.ok || !res.body) {
    const json = await res.json().catch(() => null) as { error?: string } | null;
    throw new StartError(json?.error || "The document could not be written. Try again.");
  }
  const titles = deliverableFor("consultant", kind).sections.map(x => x.title);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let shown = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done) break;
    text += decoder.decode(value, { stream: true });
    const now = Date.now();
    if (onSections && now - last > 350) {
      last = now;
      const all = parseDocumentDraft(text, titles) ?? [];
      const complete = all.slice(0, -1);
      if (complete.length > shown) { shown = complete.length; onSections(complete); }
    }
  }
  text += decoder.decode();
  const drafts = parseDocumentDraft(text, titles);
  if (!drafts) throw new StartError("The document could not be written. Try again.");
  return drafts;
}

export function templateById(kind: string): TypeTemplate {
  return TYPE_CATALOG.consultant.find(t => t.id === kind) ?? TYPE_CATALOG.consultant[0];
}

/** The consultants the user already has that work as this type. */
export function existingFor(kind: string, agents: Agent[]): Agent[] {
  return agents.filter(a => a.type === "consultant" && !a.archived_at && kindFor(a) === kind);
}

/**
 * The consultant the app gives a new project of this type (Mural 3.12.: "Die
 * App entscheidet selbst … welcher Consultant ausgewählt wird"): the one the
 * user already has, the longest-serving first; else one that was archived,
 * the most recent, so its level and memory come back; else none, and a new
 * one is made.
 */
export function consultantFor(kind: string, agents: Agent[]): Agent | null {
  const active = existingFor(kind, agents);
  if (active.length) return active[0];
  const archived = agents.filter(a => a.type === "consultant" && !!a.archived_at && kindFor(a) === kind);
  return archived[archived.length - 1] ?? null;
}

async function make(type: "consultant" | "coach", tpl: TypeTemplate, name = tpl.type): Promise<Agent> {
  const all = await listAllMethods();
  const methodIds = all.filter(m => tpl.primary.includes(m.name) || tpl.secondary.includes(m.name)).map(m => m.id);
  if (methodIds.length === 0) throw new StartError("None of this type's methods are in the database yet, so it can't be created.");
  return createAgent({ type, name, description: "", tagline: tpl.sub, methodIds });
}

/**
 * Puts the team into the project. There is one current consultant (Mural
 * 3.12.: "Es wird nur noch einen aktuellen Consultant geben. Alle anderen
 * werden automatisch archiviert"; several at once is a later feature): every
 * other active consultant is archived first — which also frees the plan's
 * slots, so a new one can always be made — then `reuse` is brought back if it
 * was archived, or a new consultant is made from the plan's type. Archived is
 * not deleted: old projects still open with their consultant, and the Agent
 * Dashboard can restore one.
 *
 * The Assistant is the user's own when there is one, otherwise a new one —
 * and if that cannot be made (a plan limit) the project simply starts without
 * it: the Assistant is a help, not a precondition.
 */
export async function activateTeam(input: {
  plan: StartPlan;
  reuse: Agent | null;
  agents: Agent[];
  ensureProject: () => Promise<Project>;
}): Promise<{ project: Project; created: Agent[]; archived: string[]; restored: string | null }> {
  const { plan, reuse, agents, ensureProject } = input;
  const created: Agent[] = [];
  let project = await ensureProject();

  const others = agents.filter(a => a.type === "consultant" && !a.archived_at && a.id !== reuse?.id);
  await Promise.all(others.map(a => setAgentArchived(a.id, true)));
  const archived = others.map(a => a.id);

  let restored: string | null = null;
  if (reuse?.archived_at) {
    await setAgentArchived(reuse.id, false);
    restored = reuse.id;
  }
  const consultant = reuse ?? await make("consultant", templateById(plan.kind));
  if (!reuse) created.push(consultant);
  project = await assignAgent(project.id, "consultant", consultant.id, "Consultant selected", project);

  let assistant: Agent | null = agents.find(a => a.type === "coach" && !a.archived_at) ?? null;
  if (!assistant) {
    try {
      // Named for what it is (Ana, 2026-12-04): the help beside the consultant,
      // not a second adviser with a type of its own.
      assistant = await make("coach", TYPE_CATALOG.coach[0], "Assistant");
      created.push(assistant);
    } catch { assistant = null; }
  }
  if (assistant) {
    try { project = await assignAgent(project.id, "coach", assistant.id, "Assistant selected", project); } catch { /* the tab offers the picker */ }
  }
  return { project, created, archived, restored };
}
