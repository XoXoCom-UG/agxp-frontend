export interface TopicMarker {
  /** 1-based station the agent is currently working on. */
  index: number;
  total: number;
  label: string;
}

/** Something the agent learned that also holds in the user's future projects. */
export interface MemoryNote {
  /** branche | systeme | budget | entscheidung | widerstand | vorliebe | note */
  kind: string;
  fact: string;
}

/** A file the user attached, as stored in Supabase Storage. */
export interface FileRef {
  /** Object path inside the bucket: "<userId>/<projectId>/<uuid>.<ext>". */
  path: string;
  /** What the file was called on the user's machine, for the chip. */
  name: string;
  mime: string;
}

export interface ProjectTitle {
  name: string;
  /** Empty when the agent gave a name and no description. */
  description: string;
}

/**
 * A method the consultant has refined in the conversation
 * ([[METHOD: Label | NN | what the method now says]], Ana 2026-12-04): the
 * Methods panel shows this instead of the first draft, with its percentage.
 */
export interface MethodUpdate {
  label: string;
  pct: number;
  text: string;
  /** Which consultant answer said it, counted from 1 (set by lib/conversation-state.ts). */
  turn?: number;
}

export interface ParsedMessage {
  text: string;
  choices: string[];
  /**
   * The options are ticked and sent together instead of answering on one tap.
   *
   * Some questions are not a fork in the road. "Which of these terms do you
   * already know?" is true of several at once, and offering it as one-tap
   * buttons forced a wrong answer — whichever was tapped, the rest were
   * silently "no". At first the agent marked those with a + ([[CHOICES+]]),
   * but it left the + off whenever the options looked exclusive, and people
   * still could not pick two (Ana, 2026-11-20: "for most of them, apart
   * from the yes or no ones, I want to be able to select several"). So the
   * app decides now:
   * every list is a multiple choice except a yes/no one (isYesNoChoice). The
   * + is still read, and no longer needed.
   */
  multi: boolean;
  progress: number | null;
  /** Which interview station the agent is on ([[TOPIC: 3/8 Pain points]]). */
  topic: TopicMarker | null;
  /** Set when this message IS the finished deliverable ([[DOC: Change Plan]]). */
  doc: string | null;
  /** Lessons the agent wants to carry into later projects ([[MEMORY: ...]]). */
  memories: MemoryNote[];
  /** The project's industry, once the agent knows it ([[INDUSTRY: Banking]]). */
  industry: string | null;
  /** The name the agent gave the project ([[TITLE: Name | one line]]). */
  title: ProjectTitle | null;
  /** Files attached to this message ([[FILE: path | name | mime]]). */
  files: FileRef[];
  /** Methods this reply refined ([[METHOD: Label | NN | text]]). */
  methods: MethodUpdate[];
  /** Methods whose Refine this reply finished ([[REFINED: Label]]): the document is written again. */
  refined: string[];
  /**
   * Method modules the dynamic consultant asks the app to run ([[RUN: method-id]],
   * lib/dynamic-consultant.ts). Only the id: the backend checks it against the
   * registry and the project before anything runs.
   */
  runs: string[];
}

/*
 * What a yes/no answer starts with, in the languages people write here
 * (German, English, Romanian). Matched at the start of the option and as a
 * whole word, so "Ja, erstelle das Dokument" is a yes and "Nur intern" is not
 * a "nu".
 */
const YES = /^(ja|jawohl|klar|na klar|gern|gerne|genau|yes|yeah|yep|sure|ok|okay|da|sigur)(?![\p{L}\d])/iu;
const NO = /^(nein|nee|noch nicht|lieber nicht|nicht jetzt|später|no|nope|not yet|not now|later|nu|încă nu|inca nu|mai târziu|mai tarziu)(?![\p{L}\d])/iu;
/** The "I can't say" option a yes/no question often carries. */
const UNSURE = /^(weiß nicht|weiss nicht|keine ahnung|unsicher|nicht sicher|vielleicht|i don'?t know|don'?t know|not sure|unsure|maybe|nu știu|nu stiu|poate)(?![\p{L}\d])/iu;

/**
 * Is this list the answers to a yes/no question? Every option is a yes, a no
 * or an "I don't know", and at least one is a yes or a no. Those keep the
 * one-tap buttons; every other list lets several options be ticked.
 */
export function isYesNoChoice(choices: string[]): boolean {
  let decisive = 0;
  for (const raw of choices) {
    // Leading quotes, dashes or an emoji the model put in front.
    const c = raw.replace(/^[^\p{L}\d]+/u, "").trim();
    if (YES.test(c) || NO.test(c)) decisive++;
    else if (!UNSURE.test(c)) return false;
  }
  return decisive > 0;
}

/**
 * Strips the markers the system prompt asks the model to append
 * ([[CHOICES: ...]], [[PROGRESS: NN]], [[TOPIC: n/N Label]], [[DOC: Title]])
 * and returns them as structured data. Markers are stored verbatim in the DB
 * (the raw model reply) — parsing happens only at render time, so history
 * reloads recompute everything the same way.
 */
export function parseMarkers(raw: string): ParsedMessage {
  let text = raw;
  let choices: string[] = [];
  let multi = false;
  let progress: number | null = null;
  let topic: TopicMarker | null = null;
  let doc: string | null = null;

  // One regex for both forms, so a "+" can never be read as part of an
  // option: [[CHOICES: a|b]] picks one, [[CHOICES+: a|b]] picks several.
  const choicesMatch = text.match(/\[\[CHOICES\s*(\+?)\s*:\s*([\s\S]*?)\]\]/i);
  if (choicesMatch) {
    choices = choicesMatch[2].split("|").map(s => s.trim()).filter(Boolean);
    // One option is not a choice, it is a button that answers for the user.
    // A yes/no question has one answer; everything else may have several.
    multi = choices.length >= 2 && !isYesNoChoice(choices);
    text = text.replace(choicesMatch[0], "");
  }

  const progressMatch = text.match(/\[\[PROGRESS:\s*(\d{1,3})\s*\]\]/i);
  if (progressMatch) {
    progress = Math.max(0, Math.min(100, parseInt(progressMatch[1], 10)));
    text = text.replace(progressMatch[0], "");
  }

  const topicMatch = text.match(/\[\[TOPIC:\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*([^\]]*)\]\]/i);
  if (topicMatch) {
    const total = Math.max(1, parseInt(topicMatch[2], 10));
    topic = {
      index: Math.max(1, Math.min(total, parseInt(topicMatch[1], 10))),
      total,
      label: topicMatch[3].trim(),
    };
    text = text.replace(topicMatch[0], "");
  }

  const docMatch = text.match(/\[\[DOC:\s*([^\]]*)\]\]/i);
  if (docMatch) {
    doc = docMatch[1].trim() || null;
    text = text.replace(docMatch[0], "");
  }

  let industry: string | null = null;
  const industryMatch = text.match(/\[\[INDUSTRY:\s*([^\]]*)\]\]/i);
  if (industryMatch) {
    industry = industryMatch[1].trim() || null;
    text = text.replace(industryMatch[0], "");
  }

  /*
   * [[TITLE: Name | one line]]. The pipe is optional — a model that gives a
   * name and no description is giving us the useful half, and dropping the
   * whole marker over a missing sentence would leave the project called
   * "New Project" forever.
   */
  let title: ProjectTitle | null = null;
  const titleMatch = text.match(/\[\[TITLE:\s*([^\]]*)\]\]/i);
  if (titleMatch) {
    const [rawName, ...rest] = titleMatch[1].split("|");
    const name = rawName.trim();
    if (name) title = { name, description: rest.join("|").trim() };
    text = text.replace(titleMatch[0], "");
  }

  // METHOD can appear more than once too: one per method the reply sharpened.
  const methods: MethodUpdate[] = [];
  const methodRaws = text.match(/\[\[METHOD:\s*[^\]]*\]\]/gi) ?? [];
  for (const raw of methodRaws) {
    const inner = raw.replace(/^\[\[METHOD:\s*/i, "").replace(/\]\]$/, "");
    const [label, pctRaw, ...rest] = inner.split("|").map(x => x.trim());
    const n = Number((pctRaw ?? "").replace("%", ""));
    const body = rest.join("|").replace(/\s+/g, " ").trim();
    if (label && Number.isFinite(n) && body) {
      methods.push({ label, pct: Math.max(0, Math.min(100, Math.round(n))), text: body.slice(0, 600) });
    }
    text = text.replace(raw, "");
  }

  const refined: string[] = [];
  for (const raw of text.match(/\[\[REFINED:\s*[^\]]*\]\]/gi) ?? []) {
    const label = raw.replace(/^\[\[REFINED:\s*/i, "").replace(/\]\]$/, "").trim();
    if (label) refined.push(label);
    text = text.replace(raw, "");
  }

  const runs: string[] = [];
  for (const raw of text.match(/\[\[RUN:\s*[^\]]*\]\]/gi) ?? []) {
    const id = raw.replace(/^\[\[RUN:\s*/i, "").replace(/\]\]$/, "").trim().toLowerCase();
    if (/^[a-z0-9-]{1,60}$/.test(id) && !runs.includes(id)) runs.push(id);
    text = text.replace(raw, "");
  }

  // Unlike the others, MEMORY can appear more than once in one answer.
  const memories: MemoryNote[] = [];
  const raws = text.match(/\[\[MEMORY:\s*[^\]]*\]\]/gi) ?? [];
  for (const raw of raws) {
    const inner = raw.replace(/^\[\[MEMORY:\s*/i, "").replace(/\]\]$/, "");
    const parts = inner.split("|");
    const fact = (parts.length > 1 ? parts.slice(1).join("|") : parts[0]).trim();
    const kind = parts.length > 1 ? parts[0].trim().toLowerCase() : "note";
    if (fact) memories.push({ kind, fact });
    text = text.replace(raw, "");
  }

  // FILE is the only marker the USER writes rather than the model: the
  // composer appends one per attachment. It lives in the same protocol so
  // that an attachment survives a reload for free — the message row is the
  // whole record, exactly as it already is for memory.
  const files: FileRef[] = [];
  const fileRaws = text.match(/\[\[FILE:\s*[^\]]*\]\]/gi) ?? [];
  for (const rawFile of fileRaws) {
    const inner = rawFile.replace(/^\[\[FILE:\s*/i, "").replace(/\]\]$/, "");
    const [path, name, mime] = inner.split("|").map(x => x.trim());
    if (path) files.push({ path, name: name || path.split("/").pop() || "Datei", mime: mime || "" });
    text = text.replace(rawFile, "");
  }

  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return { text, choices, multi, progress, topic, doc, memories, industry, title, files, methods, refined, runs };
}

/** Escapes a string for use inside a RegExp. */
function reEscape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The model occasionally forgets the [[DOC: ...]] marker and just answers with
 * the whole document. The user's rule is that the deliverable must NEVER show
 * up as chat text, so a reply that is plainly the document gets treated as one
 * even without the marker.
 *
 * Two signals, either is enough:
 *  - it opens with the deliverable's own H1 ("# Transformation Concept"), or
 *  - it is long and built out of several "##" sections.
 *
 * Still deliberately strict on the second one: a normal turn that happens to
 * use a heading must not be swallowed into a document card, because that would
 * hide the agent's question.
 */
export function looksLikeDocument(text: string, title?: string): boolean {
  if (title && new RegExp(`^#\\s*${reEscape(title)}\\s*$`, "im").test(text)) return true;
  const sections = text.match(/^##\s+\S/gm)?.length ?? 0;
  return text.length > 1200 && sections >= 3;
}

/**
 * What to show while the answer is still arriving. A marker can be half
 * written at any moment ("[[CHOI"), and the raw fragment must never flash in
 * the chat, so an unfinished one at the end is cut off.
 */
export function streamingText(raw: string): string {
  const text = parseMarkers(raw).text;
  // Every COMPLETE marker is already gone, so a remaining "[[" can only be one
  // that is still arriving. Cutting from it needs the position, not a regex:
  // the moment the first of the two closing brackets lands, "[[CHOICES: a|b]"
  // no longer looks unfinished to a `[^\]]*$` pattern and the whole line
  // flashes into the chat.
  const open = text.lastIndexOf("[[");
  if (open >= 0 && text.indexOf("]]", open) === -1) return text.slice(0, open).trimEnd();
  return text.trimEnd();
}

/** True as soon as it is clear the answer is the deliverable document. */
export function streamIsDocument(raw: string): boolean {
  return /^\s*\[\[DOC:/i.test(raw);
}
