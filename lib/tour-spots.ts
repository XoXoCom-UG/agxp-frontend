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
 * The walk on the start screen: four stops at most (Ana, 2026-12-04, "at most 4
 * steps") — where to write, what helps with it, where your projects are, and
 * your settings, where this walk lives again.
 */
export const MAX_SPOTS = 4;

export const TOUR_SPOTS: Spot[] = [
  {
    anchor: "prompt-pad",
    title: "Write what you want to do",
    body: "In your own words, then press Run. Your consultant is chosen and your document is written from it right away.",
    prefer: "bottom",
  },
  {
    anchor: "prompt-help",
    title: "Not sure what to write?",
    body: "Lists to fill in, every method explained, or six quick questions that write the prompt for you.",
    prefer: "top",
  },
  {
    anchor: "history",
    title: "Your projects",
    body: "Everything you started, with its document, to pick up where you left off.",
    prefer: "bottom",
  },
  {
    anchor: "account",
    title: "You, and this walk again",
    body: "Your name, the colours, light or dark, and this walk whenever you want it.",
    prefer: "left",
  },
];

/**
 * The walk in the first chat (lib/tour.ts, CHAT_TOUR_VERSION): four stops —
 * who you write to, where, the document beside it with Refine, and the
 * Assistant. A stop whose anchor is not on screen is dropped.
 */
export const CHAT_SPOTS: Spot[] = [
  {
    anchor: "panel-consultant",
    title: "Start here: this is your Consultant",
    body: "You write to the Consultant. It already read your prompt and asks only for what is missing.",
    prefer: "right",
  },
  {
    anchor: "composer",
    title: "Answer in this box",
    body: "Type in your own words, or press one of the suggested answers above it.",
    prefer: "top",
  },
  {
    anchor: "document",
    title: "Your document, method by method",
    body: "Press Refine on a method and your consultant makes it exact. When it is done, the whole document is rewritten with what you added. Skip for now puts a method aside.",
    prefer: "left",
  },
  {
    anchor: "panel-switch",
    title: "Don't know a word? Ask the Assistant",
    body: "Select any text and press Explain. The answer comes in the Assistant tab, so your consultant's conversation stays on your project.",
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
