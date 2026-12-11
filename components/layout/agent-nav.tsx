"use client";

import { Fragment, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useAuth } from "@/lib/auth-context";
import { IconSun, IconMoon, IconUser, IconUsers, IconLogout, IconPlus, IconIndustry, IconClock, IconChart, IconMail } from "@/components/layout/agxp-icons";
import { OPEN_FEEDBACK_EVENT } from "@/components/layout/feedback-button";
import { industryHue } from "@/lib/industry";
import { PLACEHOLDER_PROJECT_NAME } from "@/lib/projects";
import { useLastProject } from "@/lib/last-project";
import { BrandLogo } from "@/components/layout/brand-logo";
import { usePresence, phaseClass } from "@/lib/use-presence";
import { SettingsSheet } from "@/components/layout/settings-sheet";
import { PlanBadge } from "@/components/layout/plan-badge";
import { readAccent, applyAccent } from "@/lib/accent";
import { readAppearance, applyAppearance } from "@/lib/appearance";
import { readLang, applyLang, useT } from "@/lib/language";
import { useEntitlement } from "@/lib/entitlement";
import { SidePanel } from "@/components/layout/side-panel";
import { ProjectHistory } from "@/components/layout/project-history";
import { AgentDashboard } from "@/components/layout/agent-dashboard-view";

type Tab = "newtask" | "history" | "agents" | "team";
/** The two places that open in a panel over the workspace (Ana, 2026-12-04). */
type PanelName = "history" | "agents";

function activeTab(pathname: string): Tab {
  if (pathname.startsWith("/dashboard/history")) return "history";
  if (pathname.startsWith("/dashboard/agents")) return "agents";
  // Not in the bar — it is in the account menu — but it is not the workspace
  // either, so "New Task" must not light up and the way back to the project must show.
  if (pathname.startsWith("/dashboard/team") || pathname.startsWith("/dashboard/feedback")) return "team";
  return "newtask";
}

/** The two places you can go from the workspace. "New task" is not one of
 *  them — it is the workspace itself, so it sits with the brand on the left
 *  (Ana, 2026-09-28 mockup) instead of in this group. Each carries an icon:
 *  a bar is easier to scan by shape than by reading four words twice. */
const TABS: { id: PanelName; href: string; label: string; icon: typeof IconClock }[] = [
  { id: "history", href: "/dashboard/history", label: "Project History", icon: IconClock },
  { id: "agents", href: "/dashboard/agents", label: "Agent Dashboard", icon: IconChart },
];

type PopoverName = "avatar" | null;

/** Mac, iPhone, iPad: the settings shortcut is Command-Comma there and
 *  Control-Comma everywhere else. */
function detectApple(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || nav.platform || "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}
const noSubscribe = () => () => {};

function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
}

/**
 * Read through useSyncExternalStore: the server can't know the platform, so
 * it and the hydrating client both say "Apple", and the real answer lands on
 * the next render — no hydration mismatch, no effect copying it into state.
 */
function useIsApple(): boolean {
  return useSyncExternalStore(noSubscribe, detectApple, () => true);
}

/** A project that was never renamed from its first message still carries the
 *  placeholder, which is no use as a label. */
function projectLabel(name: string, t: (en: string) => string): string {
  return name === PLACEHOLDER_PROJECT_NAME ? t("Untitled task") : name;
}

/** The chip's glyph takes its industry's colour; no industry, the bar's own. */
function industryStyle(category: string | null | undefined): React.CSSProperties | undefined {
  return category ? ({ "--ind-hue": industryHue(category) } as React.CSSProperties) : undefined;
}

export function AgentNav({ started, projectName, projectCategory }: {
  /** The conversation is running: the bar names the project. */
  started?: boolean;
  /** The project this bar is sitting on, so the chip can name it. */
  projectName?: string;
  /** Its industry, which picks the glyph on the chip. */
  projectCategory?: string | null;
}) {
  const { user, profileName, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  /** Where the bar goes back to. Written by the workspace whenever a project
   *  is open, so History and the Agent Dashboard both have a way back. */
  const lastProject = useLastProject();
  const { setTheme } = useTheme();
  // The team's own page. Showing the entry is a courtesy: the page and every
  // read behind it ask the database who is on the team.
  const { canSwitch } = useEntitlement();
  const [popover, setPopover] = useState<PopoverName>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Project History or the Agent Dashboard, slid in from the right. */
  const [panel, setPanel] = useState<PanelName | null>(null);
  /** The app's Profile sheet (tab bar, installed app only). */
  const [profileOpen, setProfileOpen] = useState(false);
  const initials = (profileName || user?.email || "U").slice(0, 2).toUpperCase();
  const isApple = useIsApple();
  const t = useT();
  const menuId = useId();

  // Paint the saved accent and the saved room before anything else renders
  // with the defaults. Reading localStorage during render would differ
  // between server and client, so it waits for mount — the defaults are what
  // the stylesheet already draws, so nothing flashes in the meantime.
  useEffect(() => {
    applyAccent(readAccent(), false);
    applyAppearance(readAppearance());
    applyLang(readLang());
  }, []);

  // Cmd+, on Apple and Ctrl+, elsewhere opens settings: settings.md — "people
  // often use the standard Command-Comma shortcut to open an app's settings".
  // Only the platform's own modifier counts, so Ctrl+, on a Mac stays free.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = detectApple() ? e.metaKey : e.ctrlKey;
      if (e.key === "," && mod && !e.altKey && !e.shiftKey) { e.preventDefault(); setSettingsOpen(true); }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  /** Opened from the keyboard with ArrowUp: land on the last item instead. */
  const focusLast = useRef(false);
  const tab = activeTab(pathname);
  // Scales out of the avatar and fades away on close, like the chat menus.
  const avatarPhase = usePresence(popover === "avatar");
  const menuOpen = popover === "avatar";

  // A click anywhere outside the avatar and its menu closes the menu.
  useEffect(() => {
    if (!menuOpen) return;
    function onDoc(e: PointerEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setPopover(null);
    }
    document.addEventListener("pointerdown", onDoc);
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [menuOpen]);

  // Focus moves into the menu when it opens — a menu you have to Tab into
  // is not a menu to a screen reader.
  useEffect(() => {
    if (!menuOpen) return;
    const list = menuItems(menuRef.current);
    (focusLast.current ? list[list.length - 1] : list[0])?.focus();
    focusLast.current = false;
  }, [menuOpen]);

  function closeMenu(returnFocus: boolean) {
    setPopover(null);
    if (returnFocus) triggerRef.current?.focus();
  }

  function onMenuKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const list = menuItems(menuRef.current);
    const i = list.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    if (e.key === "ArrowDown") next = list[(i + 1) % list.length];
    else if (e.key === "ArrowUp") next = list[(i - 1 + list.length) % list.length];
    else if (e.key === "Home") next = list[0];
    else if (e.key === "End") next = list[list.length - 1];
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(true); return; }
    // Tab leaves a menu rather than walking through it.
    else if (e.key === "Tab") { closeMenu(false); return; }
    if (next) { e.preventDefault(); next.focus(); }
  }

  function onTriggerKey(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      focusLast.current = e.key === "ArrowUp";
      setPopover("avatar");
    }
  }

  function toggle(name: Exclude<PopoverName, null>) {
    setPopover(p => p === name ? null : name);
  }

  return (
    // One rounded bar, read left to right (Ana's 2026-09-30 mockup): the mark,
    // a hairline, then this project and the way to start another; the two
    // other places, the theme and the account are pushed to the far end, each
    // pair split by its own hairline. Every item carries an icon, so the bar
    // is scanned by shape rather than read twice. The blue is a light in the
    // room behind the glass, not paint on the bar.
    <>
    {/* First thing a keyboard reaches: jump past the bar to the work. */}
    <a className="skip-link" href="#main-content">{t("Skip to content")}</a>
    <header className="navbar" onClick={e => e.stopPropagation()}>
      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} />}
      <div className="nb-left">
        {/* "New task" is the start screen — it doesn't create anything yet.
            The project row appears the moment the user actually picks an
            agent or sends a message (see NewTaskScreen.ensureProject), so
            abandoned starts don't leave empty projects behind. */}
        <Link className="brand nb-brand" href="/dashboard" aria-label={t("AgentiX Projects, home")}>
          <BrandLogo size={26} />
        </Link>

        <span className="nb-rule" aria-hidden="true" />

        {/* Start is not in the bar any more (Ana, 2026-10-15): it sits under the
            two agents on the "team is ready" screen, where the decision is. */}
        {lastProject && tab !== "newtask" ? (
          /* One button, not a dropdown. From History or the Agent Dashboard
             the only way back into a conversation was New Task, which starts
             over; this returns you to the one you were last in. A dropdown
             was tried and dropped on 2026-09-30 — "lieber kein Dropdown,
             weil das verwirrt". */
          <button className="nb-current" onClick={() => router.push(`/dashboard/project/${lastProject.id}`)}
            style={industryStyle(lastProject.category)}>
            <IconIndustry label={lastProject.category} size={18} />
            <span className="nbc-name">{projectLabel(lastProject.name, t)}</span>
          </button>
        ) : started ? (
          <span className="nb-current is-static" style={industryStyle(projectCategory)}>
            <IconIndustry label={projectCategory} size={18} />
            <span className="nbc-name">{projectName ? projectLabel(projectName, t) : t("Current Project")}</span>
          </span>
        ) : null}

        {/* ?new=1 so this always starts a task. Without it the button now
            lands on Home for anyone who has projects, which is the opposite
            of what it says. */}
        <Link href="/dashboard?new=1" data-tour="new-task"
          className={`nb-item nb-lead${tab === "newtask" && !started ? " active" : ""}`}
          aria-current={tab === "newtask" ? "page" : undefined}>
          {/* The label is wrapped so the bar can drop it on a narrow phone
              without losing the accessible name — see the 380px rule. */}
          <IconPlus size={15} /><span className="nb-label">{t("New Task")}</span>
        </Link>
      </div>

      <div className="nb-right">
        {/* A click opens the place in a panel from the right, over the
            workspace, instead of leaving it (Ana, 2026-12-04). They stay
            links underneath, so Cmd/Ctrl-click or a middle click still opens
            the page in a new tab, and hover still shows the address. */}
        <nav className="nb-tabs" aria-label={t("Main")}>
          {TABS.map((tb, i) => {
            const here = tab === tb.id;
            const open = panel === tb.id;
            return (
              <Fragment key={tb.id}>
                {i > 0 && <span className="nb-rule" aria-hidden="true" />}
                <Link href={tb.href} data-tour={tb.id}
                  className={`nb-item${here || open ? " active" : ""}`}
                  aria-current={here ? "page" : undefined}
                  aria-haspopup={here ? undefined : "dialog"}
                  aria-expanded={here ? undefined : open}
                  onClick={e => {
                    if (here || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    setPopover(null);
                    setPanel(tb.id);
                  }}>
                  <tb.icon size={15} />{t(tb.label)}
                </Link>
              </Fragment>
            );
          })}
        </nav>

        <span className="nb-rule" aria-hidden="true" />

        <div className="util">
          {/* Before the controls, not after: what is left has to be read on
              the way to pressing New Task, not discovered afterwards. */}
          <PlanBadge />

          <button className="icon-btn" data-tooltip={t("Switch light or dark theme")} aria-label={t("Switch light or dark theme")}
            onClick={e => { e.stopPropagation(); setTheme(document.documentElement.classList.contains("light") ? "dark" : "light"); }}>
            {/* Both icons, one hidden by the theme class — picking in JS made the
                server and client markup differ, which broke hydration. */}
            <IconSun className="ico-when-dark" />
            <IconMoon className="ico-when-light" />
          </button>

          {/* Its own positioned wrapper — the popover anchors to the avatar's own
              edge, not the whole header's, now that the avatar isn't the last
              child of .util any more (Start sits to its right). */}
          <div className="avatar-wrap" ref={wrapRef} data-tour="account">
            <button ref={triggerRef} className="avatar" aria-label={t("Account menu")} aria-haspopup="menu"
              aria-expanded={menuOpen} aria-controls={menuOpen ? menuId : undefined}
              onKeyDown={onTriggerKey}
              onClick={e => { e.stopPropagation(); toggle("avatar"); }}>
              {initials}
            </button>

            {avatarPhase !== "closed" && (
              <div ref={menuRef} id={menuId} role="menu" aria-label={t("Account")}
                className={`popover t-dropdown${phaseClass(avatarPhase)}`} data-origin="top-right"
                onKeyDown={onMenuKey}
                onClick={e => e.stopPropagation()}>
                <button className="mi" role="menuitem" tabIndex={-1}
                  aria-keyshortcuts={isApple ? "Meta+Comma" : "Control+Comma"}
                  onClick={() => {
                    // Park focus on the avatar first: the sheet hands focus back
                    // to whatever had it on open, and this menu item is about
                    // to unmount.
                    triggerRef.current?.focus();
                    setPopover(null); setSettingsOpen(true);
                  }}>
                  <IconUser size={13} />{t("Profile & settings")}
                  <span className="mi-key" aria-hidden="true">{isApple ? "⌘," : "Ctrl ,"}</span>
                </button>
                {canSwitch && (
                  <button className="mi" role="menuitem" tabIndex={-1}
                    aria-current={tab === "team" ? "page" : undefined}
                    onClick={() => { setPopover(null); router.push("/dashboard/team"); }}>
                    <IconUsers size={13} />{t("Team dashboard")}
                    <span className="mi-key mi-team" aria-hidden="true">Team</span>
                  </button>
                )}
                <hr />
                <button className="mi" role="menuitem" tabIndex={-1} onClick={() => signOut()}><IconLogout size={13} />{t("Sign out")}</button>
                {/* The legal pages have to be reachable from inside the app,
                    not only from the sign-in screen. Small, at the bottom. */}
                <div className="mi-legal" role="group" aria-label={t("Legal")}>
                  <Link role="menuitem" tabIndex={-1} href="/impressum" onClick={() => setPopover(null)}>Impressum</Link>
                  <Link role="menuitem" tabIndex={-1} href="/datenschutz" onClick={() => setPopover(null)}>Datenschutz</Link>
                  <Link role="menuitem" tabIndex={-1} href="/agb" onClick={() => setPopover(null)}>AGB</Link>
                </div>
              </div>
            )}
          </div>

        </div>
      </div>
    </header>
    {panel === "history" && (
      <SidePanel title={t("Project History")} onClose={() => setPanel(null)}>
        {close => <ProjectHistory inPanel onLeave={close} />}
      </SidePanel>
    )}
    {panel === "agents" && (
      <SidePanel title={t("Agent Dashboard")} onClose={() => setPanel(null)}>
        {close => (
          <div className="agx-main sp-agx">
            <h2 className="visually-hidden">{t("Your AI team")}</h2>
            <AgentDashboard onLeave={close} />
          </div>
        )}
      </SidePanel>
    )}

    {/* The installed app's tab bar (Android app, home-screen PWA): a floating
        glass bar at the bottom, the only chrome the app shows — the bar above
        is reduced to the mark. Hidden everywhere else by the stylesheet.
        Placed after the header in the markup and moved to the bottom of the
        .app column with `order`, so the content shrinks to make room. */}
    <nav className="app-tabbar" aria-label={t("Main")}>
      {/* Lit only on the empty start screen: inside a project nothing here is
          "where you are", and a lit New Task would read as if it were. */}
      <Link href="/dashboard?new=1" className={`atb-item${pathname === "/dashboard" ? " active" : ""}`}
        aria-current={pathname === "/dashboard" ? "page" : undefined}>
        <IconPlus size={22} /><span>{t("New Task")}</span>
      </Link>
      {TABS.map(tb => (
        <Link key={tb.id} href={tb.href} className={`atb-item${tab === tb.id ? " active" : ""}`}
          aria-current={tab === tb.id ? "page" : undefined}>
          <tb.icon size={22} /><span>{t(tb.id === "history" ? "History" : "Agents")}</span>
        </Link>
      ))}
      <button type="button" className={`atb-item${profileOpen || tab === "team" ? " active" : ""}`}
        aria-haspopup="dialog" aria-expanded={profileOpen} onClick={() => setProfileOpen(true)}>
        <span className="atb-avatar" aria-hidden="true">{initials}</span><span>{t("Profile")}</span>
      </button>
    </nav>

    {profileOpen && (
      <ProfileSheet
        name={profileName || user?.email || ""}
        email={profileName ? user?.email ?? "" : ""}
        initials={initials}
        canSwitch={canSwitch}
        onClose={() => setProfileOpen(false)}
        onSettings={() => { setProfileOpen(false); setSettingsOpen(true); }}
        onTheme={() => setTheme(document.documentElement.classList.contains("light") ? "dark" : "light")}
        onFeedback={() => { setProfileOpen(false); window.dispatchEvent(new Event(OPEN_FEEDBACK_EVENT)); }}
        onTeam={() => { setProfileOpen(false); router.push("/dashboard/team"); }}
        onSignOut={() => { setProfileOpen(false); signOut(); }}
      />
    )}
    </>
  );
}

/**
 * The app's account page, as a sheet rising from the tab bar (iOS style):
 * everything the web bar's avatar menu and theme button hold, plus Feedback,
 * in one grouped list. Only the installed app opens it.
 */
function ProfileSheet({ name, email, initials, canSwitch, onClose, onSettings, onTheme, onFeedback, onTeam, onSignOut }: {
  name: string; email: string; initials: string; canSwitch: boolean;
  onClose: () => void; onSettings: () => void; onTheme: () => void;
  onFeedback: () => void; onTeam: () => void; onSignOut: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus();
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") onClose(); }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="app-sheet-scrim" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className="app-sheet" role="dialog" aria-modal="true" aria-label={t("Profile")} tabIndex={-1}>
        <span className="as-grabber" aria-hidden="true" />
        <div className="as-head">
          <span className="as-avatar" aria-hidden="true">{initials}</span>
          <span className="as-who">
            <strong>{name}</strong>
            {email && <small>{email}</small>}
          </span>
        </div>

        <div className="as-group">
          <button type="button" className="as-row" onClick={onSettings}><IconUser size={18} />{t("Profile & settings")}</button>
          <button type="button" className="as-row" onClick={onTheme}>
            <IconSun size={18} className="ico-when-dark" /><IconMoon size={18} className="ico-when-light" />
            <span className="ico-when-dark">{t("Light mode")}</span><span className="ico-when-light">{t("Dark mode")}</span>
          </button>
          <button type="button" className="as-row" onClick={onFeedback}><IconMail size={18} />{t("Send feedback")}</button>
          {canSwitch && <button type="button" className="as-row" onClick={onTeam}><IconUsers size={18} />{t("Team dashboard")}</button>}
        </div>

        <div className="as-group">
          <button type="button" className="as-row as-danger" onClick={onSignOut}><IconLogout size={18} />{t("Sign out")}</button>
        </div>

        <div className="as-legal">
          <Link href="/impressum" onClick={onClose}>Impressum</Link>
          <Link href="/datenschutz" onClick={onClose}>Datenschutz</Link>
          <Link href="/agb" onClick={onClose}>AGB</Link>
        </div>
      </div>
    </div>
  );
}
