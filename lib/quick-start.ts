/**
 * Quick start (Tudor, 2026-12-02: "like Duolingo"; Patryk: the interview is
 * too long, it has to be very fast and very good). Six questions, one on the
 * screen at a time, each answered with one tap — or in your own words — and
 * the prompt written from the answers. About twenty seconds; afterwards the
 * consultant knows the five things it would otherwise ask across the
 * interview (lib/command-signals.ts reads the same five), so it can draft
 * every method at once.
 *
 * English here, translated at the point of use: a German screen composes a
 * German prompt, and the reply language follows what was sent.
 *
 * Relative imports only: the test runner does not know the "@/" alias.
 */

export type QuickId = "project" | "goal" | "people" | "today" | "scale" | "timeline";

export interface QuickQuestion {
  id: QuickId;
  /** What the consultant asks, in its speech bubble. */
  ask: string;
  /** The answers one tap away. The first question has examples instead: it wants the person's own words. */
  choices: string[];
  /** The label of its line in the prompt. */
  label: string;
  /** True for the question that needs typed words (the project itself). */
  typed?: boolean;
}

export const QUICK_QUESTIONS: QuickQuestion[] = [
  {
    id: "project", typed: true, label: "Project",
    ask: "What is your project, in a few words?",
    choices: ["An app for my customers", "AI for our sales team", "A new tool for the office", "Moving our data to the cloud"],
  },
  {
    id: "goal", label: "Goal",
    ask: "What should it achieve?",
    choices: ["Save time", "Cut costs", "Grow sales", "Make customers happier", "Try a new idea"],
  },
  {
    id: "people", label: "Who is involved",
    ask: "Who is it for?",
    choices: ["My team", "Our customers", "The whole company", "Just me for now"],
  },
  {
    id: "today", label: "Today",
    ask: "How does it work today?",
    choices: ["By hand or in Excel", "With an old tool", "It does not exist yet", "Partly automated"],
  },
  {
    id: "scale", label: "Size",
    ask: "How big is it?",
    choices: ["Under 10 people", "10 to 50 people", "50 to 500 people", "More than 500 people"],
  },
  {
    id: "timeline", label: "Timeline",
    ask: "By when should it be ready?",
    choices: ["Within a month", "Within 3 months", "This year", "No deadline yet"],
  },
];

export type QuickAnswers = Partial<Record<QuickId, string>>;

type Say = (english: string) => string;
const same: Say = s => s;

/**
 * The prompt the answers make: the project on top, then one list line per
 * answer — the same "- Label: value" lines the Prompt Library writes, so the
 * Prompt Pad treats them alike. A skipped question leaves no line.
 */
export function composeQuick(answers: QuickAnswers, say: Say = same): string {
  const project = answers.project?.trim();
  const lines = QUICK_QUESTIONS
    .filter(q => q.id !== "project")
    .map(q => [q, answers[q.id]?.trim()] as const)
    .filter(([, a]) => !!a)
    .map(([q, a]) => `- ${say(q.label)}: ${a}`);
  return [project, ...lines].filter(Boolean).join("\n");
}

/** How many questions have an answer, for the progress bar. */
export function answeredCount(answers: QuickAnswers): number {
  return QUICK_QUESTIONS.filter(q => !!answers[q.id]?.trim()).length;
}
