import type { MetadataRoute } from "next";

/**
 * The web app manifest: what makes the site installable as an app (Add to Home
 * Screen on Android and iOS, Install in desktop Chrome/Edge), and what the
 * Android app (mobile/, Capacitor) shows while it loads.
 *
 * start_url is /dashboard: someone opening the installed app wants their work,
 * not the landing page. Signed out, proxy.ts sends them on to /login.
 * Icons are drawn by app/icons/* from the same mark as the favicon.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "AgentiX Projects",
    short_name: "AgentiX",
    description: "Your personal AI consultant and coach, side by side on one project.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#060607",
    theme_color: "#060607",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
