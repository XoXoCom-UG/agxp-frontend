"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { IconX } from "@/components/layout/agxp-icons";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { useExit } from "@/lib/use-exit";
import { useT } from "@/lib/language";

/** Something opened inside the panel that Escape should close first. */
const INNER_LAYERS = ".modal-overlay, .doc-overlay, .agx-info, .popover[role=\"menu\"]";

/**
 * A panel that slides in from the right over the workspace (Ana, 2026-12-04):
 * Project History and the Agent Dashboard open here instead of on a page of
 * their own, so the project stays where it was underneath.
 *
 * Closed with the ×, a click on the dimmed workspace, Escape, or by going
 * somewhere else. `children` gets a `close` that plays the exit first, for a
 * row that leads away.
 */
export function SidePanel({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: (close: () => void) => React.ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [closing, exitThen] = useExit(200);
  const close = () => exitThen(onClose);
  // Fresh closure every render; the listeners below are attached once.
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; });

  useDialogFocus(ref);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // A menu, a confirm or an opened agent inside closes on this Escape;
      // the panel waits for the next one.
      if (ref.current?.querySelector(INNER_LAYERS) || document.querySelector(".modal-overlay")) return;
      closeRef.current();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // The workspace behind does not scroll along with the panel.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  // Going somewhere else (a project opened from a list) takes the panel away.
  const pathname = usePathname();
  const [openedAt] = useState(pathname);
  useEffect(() => { if (pathname !== openedAt) onClose(); }, [pathname, openedAt, onClose]);

  return createPortal(
    <div className={`sp-overlay${closing ? " is-closing" : ""}`}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div ref={ref} className="sp-panel" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="sp-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="sp-close" onClick={close} aria-label={t("Close {name}", { name: title })}>
            <IconX size={14} />
          </button>
        </header>
        <div className="sp-body">{children(close)}</div>
      </div>
    </div>,
    document.body
  );
}
