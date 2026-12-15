"use client";

import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { useAuth } from "@/lib/auth-context";
import { createClient } from "@/lib/supabase";
import {
  TOUR_META_KEY, TOUR_VERSION, tourSeen, readLocalTour, writeLocalTour, clearLocalTour, clearLocalChatTour,
} from "@/lib/tour";
import { TourWalk } from "@/components/layout/tour-walk";

/** Settings asks for a replay through this, so it never has to own the tour. */
export const TOUR_REPLAY_EVENT = "agxp:tour-replay";

/** Anything can ask for the tour: `replayTour()` from a button, anywhere. */
export function replayTour(): void {
  clearLocalTour();
  // The chat walk too: it runs again the next time a chat starts.
  clearLocalChatTour();
  window.dispatchEvent(new Event(TOUR_REPLAY_EVENT));
}

/** How long the walk waits for the screen to have something to point at. */
const READY_POLL_MS = 300;
const READY_GIVE_UP_MS = 12000;
/** Two anchors on screen means the page has rendered, not just its spinner. */
const READY_ANCHORS = 2;

/**
 * Decides whether the introduction runs, and remembers that it did.
 *
 * Mounted once, inside Admitted, so it covers every signed-in screen and a
 * screen added later inherits it instead of being the one that forgot — the
 * same reason the beta gate lives there.
 *
 * Since 2026-12-04 (Ana: "I don't want it to be this long at the start, I want it to be
 * only on the actual app") the introduction is only the walk on the real
 * screen: no stage of its own before it. The walk waits until the page has
 * rendered its anchors, because a walk mounted over a loading spinner finds
 * nothing to point at and ends at once.
 */
export function TourHost() {
  const { user, loading } = useAuth();
  // Nothing to decide until the session has resolved. Keying the gate on the
  // account means switching account re-decides for the new one.
  if (loading || !user) return null;
  return <TourGate key={user.id} user={user} />;
}

function TourGate({ user }: { user: User }) {
  const [wanted, setWanted] = useState<boolean>(() => {
    const meta = (user.user_metadata as Record<string, unknown> | undefined)?.[TOUR_META_KEY];
    return !tourSeen(meta, readLocalTour());
  });
  /** The page has its anchors: the walk can measure them. */
  const [ready, setReady] = useState(false);

  useEffect(() => {
    function onReplay() { setReady(false); setWanted(true); }
    window.addEventListener(TOUR_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(TOUR_REPLAY_EVENT, onReplay);
  }, []);

  useEffect(() => {
    if (!wanted || ready) return;
    const start = Date.now();
    const id = window.setInterval(() => {
      const found = document.querySelectorAll("[data-tour]").length >= READY_ANCHORS;
      if (found || Date.now() - start > READY_GIVE_UP_MS) {
        window.clearInterval(id);
        setReady(true);
      }
    }, READY_POLL_MS);
    return () => window.clearInterval(id);
  }, [wanted, ready]);

  const done = useCallback(() => {
    setWanted(false);
    setReady(false);
    // This browser first, and synchronously: it is what stops a replay on
    // reload if the account write is slow, refused or offline. Then the
    // account, so a second machine starts already settled — not awaited and
    // not surfaced: an error about a tutorial flag helps nobody.
    writeLocalTour();
    createClient().auth.updateUser({ data: { [TOUR_META_KEY]: TOUR_VERSION } }).catch(() => {});
  }, []);

  return wanted && ready ? <TourWalk onDone={done} /> : null;
}
