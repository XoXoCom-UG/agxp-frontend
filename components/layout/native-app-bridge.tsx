"use client";

import { useEffect } from "react";
import { isNativeApp, NativeApp, NativeBrowser } from "@/lib/native-app";
import { callbackPathFromDeepLink } from "@/lib/native-callback";

/**
 * Inside the Android app only: when Google sign-in comes back through the
 * deep link (lib/native-callback.ts), close the Custom Tab it ran in and
 * finish the sign-in on /auth/callback in the web view. Renders nothing and
 * does nothing in a browser.
 */
const HANDLED = "agxp-native-link-handled";

export function NativeAppBridge() {
  useEffect(() => {
    if (!isNativeApp()) return;

    let done = false;
    function handle(url: string | undefined) {
      if (!url || done) return;
      const path = callbackPathFromDeepLink(url);
      if (!path) return;
      // The launch URL stays the same for the app's whole life, so after the
      // reload below it would be handled again, and again. Each link once.
      try {
        if (sessionStorage.getItem(HANDLED) === url) return;
        sessionStorage.setItem(HANDLED, url);
      } catch { /* storage blocked: the appUrlOpen path still works */ }
      done = true;
      NativeBrowser.close().catch(() => { /* already closed */ });
      window.location.replace(path);
    }

    const sub = NativeApp.addListener("appUrlOpen", d => handle(d.url));
    // The app was started by the link itself (it had been closed meanwhile).
    NativeApp.getLaunchUrl().then(d => handle(d?.url)).catch(() => {});

    return () => { sub.then(s => s.remove()).catch(() => {}); };
  }, []);

  return null;
}
