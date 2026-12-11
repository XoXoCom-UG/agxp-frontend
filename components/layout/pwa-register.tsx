"use client";

import { useEffect } from "react";

/**
 * Registers public/sw.js, which only shows an offline page when a navigation
 * fails (read that file before giving it more to do). Production only: in
 * `next dev` a worker would sit between the browser and hot reload.
 */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Not fatal: the app works the same without it, only without the
      // offline page.
    });
  }, []);
  return null;
}
