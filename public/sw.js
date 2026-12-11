/*
 * The service worker of the installed app (PWA). Registered by
 * components/layout/pwa-register.tsx, production builds only.
 *
 * Deliberately almost nothing: it caches ONE file, the offline page, and only
 * touches page navigations — and only when they fail. Nothing the app shows a
 * user (projects, messages, documents, API answers) is ever stored here: those
 * are per account, and a shared device must not keep them after sign-out
 * (lib/user-scope.ts). Every request still goes to the network first, so a
 * deploy is never hidden behind a stale cache (see stale-build-recovery.tsx).
 *
 * Changing this file: bump CACHE so the old offline page is dropped.
 */
const CACHE = "agxp-offline-v1";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Navigation preload: the page request starts while the worker boots, so
    // having a worker costs no time on a normal load.
    if (self.registration.navigationPreload) {
      await self.registration.navigationPreload.enable();
    }
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  // Pages only. Scripts, styles, images and every API call pass straight
  // through without the worker ever answering them.
  if (event.request.mode !== "navigate") return;

  event.respondWith((async () => {
    try {
      const preloaded = await event.preloadResponse;
      if (preloaded) return preloaded;
      return await fetch(event.request);
    } catch {
      const cache = await caches.open(CACHE);
      const offline = await cache.match(OFFLINE_URL);
      return offline ?? Response.error();
    }
  })());
});
