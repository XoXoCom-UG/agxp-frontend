"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/lib/language";
import { IconSpark, IconSearch } from "@/components/layout/agxp-icons";

/** Where a selection may be asked about: what the agents wrote, the methods, the document beside the chat. */
const SCOPE = ".panel .chat-body, .methods-panel .mp-body";
/** Longer than this is not a term or a sentence to explain; the composer is the place for it. */
const MAX_CHARS = 600;
/** The bar's own height, and the gap to the selection. */
const BAR_H = 36;
const GAP = 8;

interface Spot { text: string; left: number; top: number; below: boolean }

/** The selection, when it is one this bar should offer to ask about. */
function readSelection(): Spot | null {
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString().replace(/\s+/g, " ").trim();
  if (!text || text.length > MAX_CHARS) return null;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
  // Only inside the conversations and the methods, and never in something you type into.
  if (!el?.closest(SCOPE) || el.closest("textarea, input, [contenteditable='true']")) return null;
  const r = range.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  // Above the selection, like ChatGPT's "Ask"; below when there is no room, and
  // always below on a touch screen, where the system's own menu sits on top.
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const below = coarse || r.top < BAR_H + GAP + 56;
  const top = below ? r.bottom + GAP : r.top - GAP - BAR_H;
  const left = Math.min(Math.max(r.left + r.width / 2, 120), window.innerWidth - 120);
  return { text, left, top, below };
}

/**
 * "Ask Assistant" on selected text (Ana, 2026-12-04, like ChatGPT): select a
 * word or a sentence in an answer, a method or the document, and a small bar
 * offers to have the Assistant explain it — so a term that only needs
 * explaining never goes into the consultant's conversation — or to ask the
 * Assistant something about it in your own words.
 */
export function SelectionAsk({ enabled, onAsk }: {
  /** Off until there is an Assistant to ask. */
  enabled: boolean;
  onAsk: (mode: "explain" | "quote", text: string) => void;
}) {
  const t = useT();
  const [spot, setSpot] = useState<Spot | null>(null);
  const timer = useRef<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const update = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    // Waits for the selection to settle: dragging fires a change on every move.
    timer.current = window.setTimeout(() => setSpot(enabled ? readSelection() : null), 120);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const hide = (e: Event) => {
      // The conversation scrolling under a selection moves it; the bar would point at nothing.
      if (barRef.current && e.target instanceof Node && barRef.current.contains(e.target)) return;
      setSpot(null);
    };
    document.addEventListener("selectionchange", update);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("selectionchange", update);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [enabled, update]);

  useEffect(() => {
    if (!spot) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSpot(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [spot]);

  if (!enabled || !spot || typeof document === "undefined") return null;

  function go(mode: "explain" | "quote") {
    if (!spot) return;
    onAsk(mode, spot.text);
    window.getSelection()?.removeAllRanges();
    setSpot(null);
  }

  return createPortal(
    <div ref={barRef} className={`sel-ask${spot.below ? " is-below" : ""}`} role="toolbar" aria-label={t("Ask the Assistant about the selected text")}
      style={{ left: spot.left, top: spot.top }}
      // Pressing a button must not clear the selection before the click lands.
      onMouseDown={e => e.preventDefault()}>
      <button type="button" className="sel-ask-btn" onClick={() => go("explain")}>
        <IconSearch size={13} />{t("Explain")}
      </button>
      <span className="sel-ask-sep" aria-hidden="true" />
      <button type="button" className="sel-ask-btn is-main" onClick={() => go("quote")}>
        <IconSpark size={13} />{t("Ask Assistant")}
      </button>
    </div>,
    document.body,
  );
}
