"use client";

/**
 * The guided tour — what it is made of, and whether you have seen it.
 *
 * Shown once, right after the first sign-in, and replayable from Settings
 * forever after. Nothing here renders: the steps are data so the component
 * stays a renderer and the copy can be read, reviewed and changed in one
 * place, the same discipline as lib/deliverables.ts.
 *
 * WHERE THE FLAG LIVES, and why that is allowed here.
 *
 * In the account's own `user_metadata`, which lib/auth-context.tsx writes
 * straight from the browser — so the user can set it to anything they like.
 * The plan deliberately does NOT live there for exactly that reason
 * (lib/plans.ts: a plan you can write is a plan you can set to `max`). The
 * difference is what a forged value buys: here, the worst case is that
 * someone re-watches, or skips, their own tutorial. There is nothing to
 * steal, so metadata is the right home and it costs no table, no policy and
 * no migration — and unlike localStorage it follows you to a second machine,
 * which is the whole point of "shown once".
 *
 * localStorage mirrors it anyway, for two cases metadata cannot cover: the
 * decision has to be made before the write round-trips, and a write that
 * fails (offline, blocked) must not replay the tour on every single load.
 */


/**
 * Bumped when the tour changes enough that people who saw the old one should
 * see it again. A stored number lower than this counts as unseen; equal or
 * higher counts as seen, so a version rollback does not re-nag everybody.
 */
// 4: the tour of the new journey (Ana, 2026-12-04) — Prompt Pad, methods with
// percentages, Refine, the document under the methods, Ask Assistant.
// 5: only the walk on the real screen, no stage before it (Ana, 2026-12-04).
// 6: four stops at most (2026-12-04).
export const TOUR_VERSION = 6;

/** The metadata key on the account, and the mirror key in this browser. */
export const TOUR_META_KEY = "agxp_tour";
const LOCAL_KEY = "agxp.tour";

/* --- Has this person seen it? --------------------------------------------- */

/**
 * The whole decision, as a pure function of the two stored values, so the
 * awkward cases are testable without a browser or a session: a string where a
 * number was expected, a future version, a value from a half-finished write.
 *
 * Either side saying "seen" is enough. They disagree whenever a write failed
 * or a second machine is involved, and in both of those the honest reading of
 * one "yes" is yes — showing the tour to someone who has already sat through
 * it is the worse mistake of the two.
 */
export function tourSeen(metaValue: unknown, localValue: string | null): boolean {
  return asVersion(metaValue) >= TOUR_VERSION || asVersion(localValue) >= TOUR_VERSION;
}

/** -1 for anything that is not a real version, so it reads as "never seen". */
function asVersion(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : -1;
}

/** This browser's half of the answer. Safe where storage is blocked. */
export function readLocalTour(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(LOCAL_KEY);
  } catch {
    return null;
  }
}

/** Writes this browser's half. The account's half is the caller's job —
 *  it needs a Supabase client, and this module deliberately has none. */
export function writeLocalTour(version: number = TOUR_VERSION): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_KEY, String(version));
  } catch {
    // Private mode. The account metadata is still written, so the next load
    // on a working browser settles it.
  }
}

/** Forgets it in this browser, so Settings → Replay works even offline. */
export function clearLocalTour(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LOCAL_KEY);
  } catch {
    // Nothing to do; the replay button drives the tour directly anyway.
  }
}

/* --- The chat walk-through ------------------------------------------------ */

/**
 * The short walk that runs once, the first time a chat actually starts — the
 * moment the question "which one do I write to?" is real (Tudor, 2026-10-16:
 * with the Coach there too, a first user "has no idea who the main one is").
 * The big tour cannot answer it, because at sign-in no chat is on screen yet
 * and every step that points at the composer would be dropped.
 *
 * Its own flag and version, so changing the big tour does not replay this one
 * and the reverse. Same two homes as the big tour, for the same reasons.
 */
// 2: methods with percentages, the document, the Assistant (2026-12-04).
// 3: the document of methods with Refine and Skip for now (2026-12-04).
export const CHAT_TOUR_VERSION = 3;
export const CHAT_TOUR_META_KEY = "agxp_chat_tour";
const CHAT_LOCAL_KEY = "agxp.chat-tour";

export function chatTourSeen(metaValue: unknown, localValue: string | null): boolean {
  return asVersion(metaValue) >= CHAT_TOUR_VERSION || asVersion(localValue) >= CHAT_TOUR_VERSION;
}

export function readLocalChatTour(): string | null {
  if (typeof window === "undefined") return null;
  try { return window.localStorage.getItem(CHAT_LOCAL_KEY); } catch { return null; }
}

export function writeLocalChatTour(version: number = CHAT_TOUR_VERSION): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(CHAT_LOCAL_KEY, String(version)); } catch { /* the account copy still settles it */ }
}

export function clearLocalChatTour(): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.removeItem(CHAT_LOCAL_KEY); } catch { /* the replay button drives it directly anyway */ }
}
