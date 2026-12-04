"use client";

/**
 * The walk-through that points at the real screen.
 *
 * The concept tour (lib/tour.ts) answers "what is this app for". This one
 * answers "where do I press", and it is the half that has to survive the
 * layout changing, so two rules hold it together:
 *
 * 1. Every target is found by `data-tour="<id>"` on the real element, never
 *    by a CSS class. Classes are styling and they get renamed; a data
 *    attribute is a contract, and grepping for one finds every anchor.
 * 2. A target that is not on screen is SKIPPED, not pointed at. Half of
 *    these only exist in some states — the composer needs an agent chosen,
 *    the plan badge needs an entitlement loaded — and a tour that highlights
 *    a rectangle at 0,0 because its anchor never rendered is worse than a
 *    tour with one step fewer.
 */

export type Side = "top" | "bottom" | "left" | "right";

export interface Spot {
  /** Matches `data-tour` on the real element. */
  anchor: string;
  title: string;
  body: string;
  /** Where the bubble would like to sit. It moves if it does not fit. */
  prefer: Side;
}

/**
 * In the order you meet them: what is in front of you, then the two panels,
 * then how you talk to them, then where the result comes out, then the
 * things around the edge.
 */
export const TOUR_SPOTS: Spot[] = [
  {
    anchor: "prompt-pad",
    title: "Write your prompt here",
    body: "What you want to do, in your own words. Run picks your consultant and drafts its methods right away.",
    prefer: "bottom",
  },
  {
    anchor: "prompt-help",
    title: "Help with the prompt",
    body: "Prompt Library has lists to fill in and examples, Consulting Methods explains every method, and the quick questions write the prompt for you.",
    prefer: "top",
  },
  {
    anchor: "new-task",
    title: "A new project starts here",
    body: "It opens an empty Prompt Pad. Nothing is saved until you press Start, so it costs nothing.",
    prefer: "bottom",
  },
  {
    anchor: "panel-consultant",
    title: "Your Consultant sits on this side",
    body: "You write to the Consultant. It guides you through your project and builds your document from what you work out together.",
    prefer: "right",
  },
  {
    anchor: "composer",
    title: "Answer here",
    body: "Type, or press one of the suggested answers above the box. The paper clip takes PDFs and images, and the consultant reads them directly.",
    prefer: "top",
  },
  {
    anchor: "rail",
    title: "How much is generated",
    body: "All your methods together, from your prompt and every answer since. Refine all methods starts the questions for all of them at once.",
    prefer: "left",
  },
  {
    anchor: "methods",
    title: "Each method, with how far it is",
    body: "Open one to see what your prompt gave it and what is still missing. Refine has your consultant explain it and ask what makes it exact.",
    prefer: "left",
  },
  {
    anchor: "document",
    title: "The whole document, under the methods",
    body: "It grows with every answer. Create the full document whenever you want it, and open it to read, export or compare versions.",
    prefer: "left",
  },
  {
    anchor: "panel-switch",
    title: "Methods here, the Assistant one tab away",
    body: "The Assistant explains terms and answers questions without interrupting your consultant. Select any text and press Explain or Ask Assistant to send it there.",
    prefer: "left",
  },
  {
    anchor: "history",
    title: "Everything you have worked on",
    body: "Past projects, their documents, and what state each one is in.",
    prefer: "bottom",
  },
  {
    anchor: "agents",
    title: "Your consultants",
    body: "They level up with every project you finish together, and carry what they learned into the next one.",
    prefer: "bottom",
  },
  {
    anchor: "plan",
    title: "What is left of your plan",
    body: "How many projects you have used. It turns into a link to the plan when you are close.",
    prefer: "bottom",
  },
  {
    anchor: "account",
    title: "You, and how it all looks",
    body: "Your name, the colour, light or dark, and this tour, whenever you want it again.",
    prefer: "left",
  },
];

/**
 * The chat walk (lib/tour.ts, CHAT_TOUR_VERSION): who is who, and where to
 * write, then the new parts of the screen (2026-12-04) — the methods with
 * their percentages, the document under them, and the Assistant with Ask on a
 * selection. Anchors are the same ones the long walk uses; a stop whose anchor
 * is not on screen is dropped, exactly as there.
 */
export const CHAT_SPOTS: Spot[] = [
  {
    anchor: "panel-consultant",
    title: "Start here: this is your Consultant",
    body: "You write to the Consultant. It already read your prompt and asks only for what is missing. Nothing else is needed to get a result.",
    prefer: "right",
  },
  {
    anchor: "composer",
    title: "Answer in this box",
    body: "Type in your own words, or press one of the suggested answers above it. The paper clip takes a PDF or an image if that says it better.",
    prefer: "top",
  },
  {
    anchor: "methods",
    title: "Your methods, already drafted",
    body: "Each one shows how much your prompt could fill in. Open it to see what is missing, and press Refine to make it exact with your consultant.",
    prefer: "left",
  },
  {
    anchor: "document",
    title: "The document, under the methods",
    body: "It grows with every answer. Create the full document whenever you are ready.",
    prefer: "left",
  },
  {
    anchor: "panel-switch",
    title: "Don't know a word? Ask the Assistant",
    body: "Select any text in an answer or the document and press Explain. The Assistant answers in its own tab, so your consultant's conversation stays on your project.",
    prefer: "left",
  },
];

/* --- Where the bubble goes ------------------------------------------------ */

export interface Rect { x: number; y: number; width: number; height: number }
export interface Box { width: number; height: number }
export interface Placed { left: number; top: number; side: Side }

/** Breathing room between the highlighted thing and the bubble. */
export const GAP = 14;
/** How close to the window edge the bubble may come. */
const EDGE = 10;

/**
 * Put the bubble beside the target, on the preferred side if it fits and on
 * the best of the others if it does not.
 *
 * Pure, and separated from the component on purpose: this is the part with
 * the arithmetic, the part that silently puts a panel half off-screen on a
 * laptop nobody tested on, and the only part worth testing. The component
 * measures and renders; the decision lives here.
 */
export function placeBubble(
  target: Rect, bubble: Box, view: Box, prefer: Side, gap: number = GAP,
): Placed {
  const room: Record<Side, number> = {
    top: target.y,
    bottom: view.height - (target.y + target.height),
    left: target.x,
    right: view.width - (target.x + target.width),
  };
  const need = (s: Side) => (s === "top" || s === "bottom" ? bubble.height : bubble.width) + gap;

  // The preferred side, then its opposite, then whichever has the most room.
  // Opposite first because a flip keeps the bubble on the same axis, which
  // reads as the same tour rather than as the panel jumping around.
  const order: Side[] = [prefer, OPPOSITE[prefer], ...SIDES.filter(s => s !== prefer && s !== OPPOSITE[prefer])];
  const side = order.find(s => room[s] >= need(s))
    // Nothing fits — a phone, usually. Take the roomiest and let the clamp
    // below keep it on screen; overlapping the target beats being off it.
    ?? SIDES.reduce((a, b) => (room[a] >= room[b] ? a : b));

  let left: number, top: number;
  if (side === "top" || side === "bottom") {
    left = target.x + target.width / 2 - bubble.width / 2;
    top = side === "top" ? target.y - gap - bubble.height : target.y + target.height + gap;
  } else {
    top = target.y + target.height / 2 - bubble.height / 2;
    left = side === "left" ? target.x - gap - bubble.width : target.x + target.width + gap;
  }

  return { side, left: clamp(left, bubble.width, view.width), top: clamp(top, bubble.height, view.height) };
}

const SIDES: Side[] = ["bottom", "top", "right", "left"];
const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** Keeps an edge inside the window — and, when the bubble is simply bigger
 *  than the window, pins it to the top/left rather than pushing it past both
 *  edges at once. */
function clamp(v: number, size: number, limit: number): number {
  const max = limit - size - EDGE;
  if (max <= EDGE) return EDGE;
  return Math.max(EDGE, Math.min(v, max));
}
