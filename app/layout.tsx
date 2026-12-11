import type { Metadata, Viewport } from "next";
import { Familjen_Grotesk, IBM_Plex_Mono, Schibsted_Grotesk } from "next/font/google";
import "./globals.css";
import "./agxp-design.css";
import "./doc-visuals.css";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { AuthProvider } from "@/lib/auth-context";
import { CookieBanner } from "@/components/layout/cookie-banner";
import { StaleBuildRecovery } from "@/components/layout/stale-build-recovery";
import { MascotDefs } from "@/components/layout/agent-mascot";
import { TooltipWarmth } from "@/components/layout/tooltip-warmth";
import { PwaRegister } from "@/components/layout/pwa-register";
import { NativeAppBridge } from "@/components/layout/native-app-bridge";
import { SITE_URL } from "@/lib/site-url";

/**
 * Three typefaces, one job each, chosen for AgentiX rather than borrowed from
 * the default AI-SaaS stack (Ana, 2026-09-27):
 *
 *   Familjen Grotesk   names, headings, numbers: the things you look AT.
 *                      A Swedish grotesk with a distinct g and a; it gives the
 *                      agents a voice without turning into a novelty face.
 *   Schibsted Grotesk  everything you read THROUGH. Drawn for a newsroom, so
 *                      it holds up in long answers and in the documents.
 *   IBM Plex Mono      data only: station 8/8, percentages, code. Plex reads
 *                      as consulting, not as a terminal.
 *
 * Loaded through next/font, not a Google Fonts <link>: the CSP in
 * next.config.ts allows `font-src 'self'` only, and next/font self-hosts the
 * files, so this stays inside the policy instead of widening it.
 */
const sans = Schibsted_Grotesk({ subsets: ["latin", "latin-ext"], display: "swap", variable: "--font-sans" });
const display = Familjen_Grotesk({ subsets: ["latin", "latin-ext"], display: "swap", variable: "--font-display" });
const mono = IBM_Plex_Mono({ subsets: ["latin", "latin-ext"], display: "swap", weight: ["400", "500"], variable: "--font-mono-face" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "AgentiX Projects · Train your AI project agents",
    template: "%s · AgentiX",
  },
  description:
    "Your personal AI consultant. Describe your project once and get tailored consulting methods, drafted at once and sharpened with you.",
  applicationName: "AgentiX Projects",
  // Installed on an iPhone home screen: open full screen, named "AgentiX".
  // The manifest (app/manifest.ts) is linked by Next automatically.
  appleWebApp: { capable: true, title: "AgentiX", statusBarStyle: "black" },
  robots: { index: false, follow: false }, // private app — keep out of search engines
  openGraph: {
    title: "AgentiX Projects · Train your AI project agents",
    description: "Your personal AI consultant, with tailored consulting methods for your project.",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAFAF9" },
    { media: "(prefers-color-scheme: dark)", color: "#060607" },
  ],
};

/** `androidBridge` is what Capacitor's web view injects; display-mode
 *  standalone is the PWA opened from the home screen, and
 *  `navigator.standalone` is the same on an iPhone ("Add to Home Screen" in
 *  Safari), for the iOS versions that do not report the display mode. It also
 *  marks `kb-open` while the on-screen keyboard is up: the window is then
 *  well under the tallest it has been at this width (it resizes for the
 *  keyboard), which focus alone cannot tell. */
const APP_SHELL_SCRIPT = `try{(function(){
var d=document.documentElement;
if(!(window.androidBridge||navigator.standalone===true||window.matchMedia('(display-mode: standalone)').matches))return;
d.classList.add('app-shell');
var w=0,tall=0;
function kb(){var iw=window.innerWidth,ih=window.innerHeight;
if(iw!==w){w=iw;tall=ih;}if(ih>tall)tall=ih;
d.classList.toggle('kb-open',ih<tall*0.8);}
kb();window.addEventListener('resize',kb);
})()}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${sans.variable} ${display.variable} ${mono.variable}`}>
      {/* suppressHydrationWarning: browser extensions (e.g. ColorZilla's
          cz-shortcut-listen) inject attributes onto <body> before React
          hydrates — a real mismatch, but not one the app caused or can avoid. */}
      <body suppressHydrationWarning>
        {/* Before anything is drawn: mark the page as running as an installed
            app (the Android app in mobile/, or the PWA from the home screen),
            so the phone layout with the bottom tab bar (agxp-design.css,
            "APP SHELL") is the first thing painted, not a flash of the web bar. */}
        <script dangerouslySetInnerHTML={{ __html: APP_SHELL_SCRIPT }} />
        {/* The mascots' shared gradients, once for the whole app. */}
        <MascotDefs />
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
          <StaleBuildRecovery />
          <PwaRegister />
          <NativeAppBridge />
          <TooltipWarmth />
          {/* Inside the provider: the privacy settings also hold the agent
              memory choice, which belongs to the signed-in account. */}
          <AuthProvider>
            {children}
            <CookieBanner />
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
