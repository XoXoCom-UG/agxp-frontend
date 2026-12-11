"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { IconShare, IconX, IconDownload } from "@/components/layout/agxp-icons";
import { BrandMark } from "@/components/layout/brand-logo";
import { useT } from "@/lib/language";

/**
 * "Put AgentiX on your home screen", once, on a phone in a browser tab.
 *
 * Android Chrome offers the install itself (`beforeinstallprompt`), so the
 * card carries an Install button that opens Chrome's own dialog. Safari on an
 * iPhone has no such event and no button a page may press: the only way is
 * Share → Add to Home Screen, so the card says exactly that. Opened from the
 * home screen it runs as an app (app/manifest.ts, `appleWebApp` in
 * app/layout.tsx) with the phone layout ("APP SHELL" in agxp-design.css).
 *
 * Never inside the installed app (html.app-shell), never on a wide screen,
 * and closing it is remembered in this browser.
 */
const DISMISSED = "agxp-install-hint-dismissed";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

function dismissed(): boolean {
  try { return localStorage.getItem(DISMISSED) === "1"; } catch { return true; }
}

/** A phone-sized browser tab that is not already the installed app. */
function eligible(): boolean {
  return !document.documentElement.classList.contains("app-shell") && !dismissed()
    && window.matchMedia("(max-width: 900px)").matches;
}

/** Safari on an iPhone or iPad. iPadOS reports itself as a Mac; a touch
 *  screen gives it away. */
function iosTab(): boolean {
  const ua = navigator.userAgent;
  return eligible() && (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1));
}

const noSubscribe = () => () => {};

export function InstallHint() {
  const t = useT();
  // Read through useSyncExternalStore: the server knows no browser, so it and
  // the hydrating client both say "no", and the real answer comes next render.
  const ios = useSyncExternalStore(noSubscribe, iosTab, () => false);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [closed, setClosed] = useState(false);

  // Android Chrome: the install dialog is Chrome's own, offered by this event.
  useEffect(() => {
    function onPrompt(e: Event) {
      if (!eligible()) return;
      e.preventDefault();
      setPrompt(e as InstallPrompt);
    }
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const mode = closed ? null : ios ? "ios" : prompt ? "android" : null;

  function close() {
    try { localStorage.setItem(DISMISSED, "1"); } catch { /* shown again next time */ }
    setClosed(true);
  }

  async function install() {
    if (!prompt) return;
    await prompt.prompt();
    await prompt.userChoice.catch(() => null);
    close();
  }

  if (!mode) return null;

  return (
    <div className="install-hint" role="dialog" aria-label={t("Install AgentiX")}>
      <span className="ih-icon" aria-hidden="true">
        {/* The mark, as it will look on the home screen. */}
        <BrandMark size={44} />
      </span>
      <div className="ih-text">
        <strong>{t("Install AgentiX")}</strong>
        {mode === "ios" ? (
          <span>
            {t("Tap")} <IconShare size={14} className="ih-inline" /> {t("Share, then “Add to Home Screen”.")}
          </span>
        ) : (
          <span>{t("Use it like an app, from your home screen.")}</span>
        )}
      </div>
      {mode === "android" && (
        <button type="button" className="ih-install" onClick={install}>
          <IconDownload size={14} />{t("Install")}
        </button>
      )}
      <button type="button" className="ih-close" onClick={close} aria-label={t("Close")}>
        <IconX size={14} />
      </button>
    </div>
  );
}
