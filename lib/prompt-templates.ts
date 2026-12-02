/**
 * The Prompt Library (meeting 2026-11-27, Patryk: "Liste ist besser als Text").
 *
 * A template is a short list of what the consultant needs to know about a kind
 * of project — "Industry:", "Project goal:", "Desired business value:" — that
 * is written into the start field as a list. The person clicks a line and types
 * after the colon; Tab walks to the next line. What the consultant receives is
 * the filled lines only: the project's size, goal and people up front instead
 * of asked for one by one across the interview, which is where the tokens went
 * (Patryk, 2026-11-20 and 2026-11-27: more information at the start, so the
 * methods can be drafted at once and the right consultant chosen).
 *
 * Titles and labels are English here and go through the app's translator at
 * the point of use, so a German screen writes a German list — the reply
 * language follows what the person sent (lib/reply-language.ts).
 */

export interface PromptTemplate {
  id: string;
  /** A few words: what kind of project this is. The list's first line. */
  title: string;
  /** One line on the card: when to take this one. */
  blurb: string;
  /** What to fill in, in order. Each becomes a line "- Label: ". */
  items: string[];
}

export const PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: "general",
    title: "General project",
    blurb: "Any project, described in five lines.",
    items: ["Project summary", "Industry", "Project size", "Project goal", "Timeline"],
  },
  {
    id: "ai-app",
    title: "Creating an app with AI",
    blurb: "You want to build an app, with AI or for AI.",
    items: ["Purpose of the app", "Who will use it", "What it should do", "Data you already have", "Desired business value", "Timeline"],
  },
  {
    id: "it-project",
    title: "IT project",
    blurb: "A system to introduce, replace or connect.",
    items: ["Your role", "What you want to implement", "Project goal", "Who is involved", "Deadline"],
  },
  {
    id: "ai-process",
    title: "AI in a process",
    blurb: "A process today that AI should take over or speed up.",
    items: ["Your role", "The process today", "What AI should do", "Who works with it", "A good first result"],
  },
  {
    id: "team-change",
    title: "Change in the team",
    blurb: "People have to work differently from a certain date.",
    items: ["Your team", "What changes", "From when", "What people fear"],
  },
  {
    id: "idea",
    title: "Business idea",
    blurb: "An idea you want to test before you build it.",
    items: ["Your idea", "Who it is for", "How it is solved today", "Your first step"],
  },
  {
    id: "no-idea",
    title: "Not sure where to start",
    blurb: "A problem, and no plan yet.",
    items: ["Your role", "Your problem", "What you have tried"],
  },
];

type Say = (english: string) => string;
const same: Say = s => s;

/** One list line: "- Label: value". The value may be empty. */
const ITEM = /^- ([^:\n]+):[ \t]*(.*)$/;

/** The text a template writes into the field: its title, then one empty line per item. */
export function templateText(template: PromptTemplate, say: Say = same): string {
  return [say(template.title), ...template.items.map(i => `- ${say(i)}: `)].join("\n");
}

/** Where each line starts, and the line itself. */
function linesOf(text: string): { start: number; line: string }[] {
  const out: { start: number; line: string }[] = [];
  let start = 0;
  for (const line of text.split("\n")) {
    out.push({ start, line });
    start += line.length + 1;
  }
  return out;
}

/** Where typing begins on a list line: just after "- Label: ". Null when the line is not one. */
function valueStart(line: string): number | null {
  const m = ITEM.exec(line);
  return m ? line.length - m[2].length : null;
}

/**
 * The caret for a click or a Tab at `pos`: on a list line, a caret inside the
 * "- Label: " part moves to just after it, so clicking anywhere on the line
 * lands where the answer goes. Anywhere else the caret stays where it is.
 */
export function caretFor(text: string, pos: number): number {
  for (const { start, line } of linesOf(text)) {
    if (pos < start || pos > start + line.length) continue;
    const v = valueStart(line);
    return v !== null && pos - start < v ? start + v : pos;
  }
  return pos;
}

/**
 * The end of the next list line after the one holding `from` — where Tab goes.
 * The first line still empty wins over a filled one, so Tab after a template
 * walks the blanks; null when no list line follows.
 */
export function nextField(text: string, from: number): number | null {
  const lines = linesOf(text);
  const here = lines.findIndex(l => from >= l.start && from <= l.start + l.line.length);
  const after = lines.slice(here + 1).filter(l => valueStart(l.line) !== null);
  const pick = after.find(l => ITEM.exec(l.line)![2].trim() === "") ?? after[0];
  return pick ? pick.start + pick.line.length : null;
}

/** The first list line still empty, as a caret position; null when every line is filled. */
export function firstEmptyField(text: string): number | null {
  for (const { start, line } of linesOf(text)) {
    const m = ITEM.exec(line);
    if (m && m[2].trim() === "") return start + line.length;
  }
  return null;
}

/**
 * What the consultant receives: the text with every list line left empty taken
 * out, and a template's title dropped when none of its lines was filled. An
 * empty line never reaches the consultant (it would only ask about it again).
 */
export function cleanPrompt(text: string): string {
  const kept = text.split("\n").filter(line => {
    const m = ITEM.exec(line);
    return !m || m[2].trim() !== "";
  });
  // A heading (a line that is not a list item) followed by no list item.
  const out = kept.filter((line, i) => {
    if (ITEM.test(line) || line.trim() === "") return true;
    const wasHeading = text.split("\n").some((l, j, all) => l === line && ITEM.test(all[j + 1] ?? ""));
    return !wasHeading || ITEM.test(kept[i + 1] ?? "");
  });
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
