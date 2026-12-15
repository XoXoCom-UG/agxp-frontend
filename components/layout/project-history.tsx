"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { listProjects, renameProject, discardEmptyProjects, PLACEHOLDER_PROJECT_NAME, type Project } from "@/lib/projects";
import { loadProjectStats, type ProjectStats } from "@/lib/project-stats";
import { ConfirmDialog } from "@/components/layout/confirm-dialog";
import { IconPencil, IconArrow, IconMore, IconSearch, IconPlus, IconAlert, IconRefresh } from "@/components/layout/agxp-icons";
import { SkeletonRows } from "@/components/layout/skeleton";
import { EmptyState } from "@/components/layout/empty-state";
import { archiveProjectTogether } from "@/lib/project-archive";
import { agoStr, menuKeyDown, focusFirstMenuItem } from "@/lib/utils";
import { usePresence, phaseClass } from "@/lib/use-presence";
import { useT } from "@/lib/language";

/** Active or archived: the one distinction left in the list (one project =
 *  one consultant, 2026-12-04, so a project is either holding a place or not). */
type View = "active" | "archived";

const NO_QUERY = new URLSearchParams();

/**
 * Project History: a search, Active / Archived, and the list, newest first
 * (Ana, 2026-12-10: "cleaner, no filters that don't make sense"). The filters by
 * period, agent type, industry and document, the overview card, the sort menu
 * and the status beside each row are gone: with one consultant per project and
 * the document written from the first prompt, they sorted projects by things
 * that no longer tell them apart.
 *
 * It opens in a panel that slides in from the right over the workspace (Ana,
 * 2026-12-04: "not a new page"), and still as a page of its own at
 * /dashboard/history for an old link. On the page the search and the view are
 * kept in the address (`q`, `view=archived`); in the panel the address belongs
 * to the open project and is left alone. `onLeave` runs when a row or
 * "New task" takes you somewhere else, so the panel closes on the way.
 */
export function ProjectHistory({ query = NO_QUERY, inPanel = false, onLeave }: {
  query?: Pick<URLSearchParams, "get">;
  inPanel?: boolean;
  onLeave?: () => void;
}) {
  const { token } = useAuth();
  const router = useRouter();
  const tr = useT();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  /** Bumped by Retry, which re-runs the load effect. */
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState(() => query.get("q") ?? "");
  const [view, setView] = useState<View>(() => (query.get("view") === "archived" || query.get("status") === "Archived" ? "archived" : "active"));
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // The menu stays mounted for its exit, by which time menuFor is already
  // null — so remember which row it belonged to (adjusted during render,
  // React's pattern for state that follows another value).
  const [lastMenuFor, setLastMenuFor] = useState<string | null>(null);
  if (menuFor && menuFor !== lastMenuFor) setLastMenuFor(menuFor);
  const menuPhase = usePresence(menuFor !== null);
  const [confirmArchive, setConfirmArchive] = useState<Project | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  /** A rename or archive that didn't go through. Shown above the list. */
  const [actionError, setActionError] = useState<string | null>(null);
  /** Read after the list, only to leave out a start nobody wrote in. */
  const [stats, setStats] = useState<Record<string, ProjectStats>>({});
  /** Until the stats are in, "no messages" cannot be told from "not read yet". */
  const [statsLoaded, setStatsLoaded] = useState(false);

  const uid = useId();
  const searchId = `${uid}-search`;
  const menuRef = useRef<HTMLDivElement>(null);
  const renameRef = useRef<HTMLInputElement>(null);
  const moreRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  // Which row the open rename belongs to, readable synchronously: Enter saves
  // and unmounts the input, and the blur that follows must not save twice.
  const renaming = useRef<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    // A start that was abandoned before the first message leaves an empty
    // project behind; it goes first, so the list below never shows it. A
    // failure here must not stop the history from loading.
    discardEmptyProjects().catch(() => 0)
      .then(() => listProjects())
      .then(p => {
        if (!alive) return;
        setProjects(p); setLoadError(false);
        setStatsLoaded(false);
        loadProjectStats(p.map(x => x.id)).then(st => { if (alive) { setStats(st); setStatsLoaded(true); } }).catch(() => {});
      })
      // An empty list here would claim "Nothing here yet" about projects that
      // exist, so a failed load gets its own state with a way out.
      .catch(() => { if (alive) setLoadError(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [token, attempt]);

  useEffect(() => {
    if (inPanel) return;
    const q = new URLSearchParams();
    if (search.trim()) q.set("q", search.trim());
    if (view === "archived") q.set("view", "archived");
    const qs = q.toString();
    // Replaces the entry rather than adding one, so Back leaves the page
    // instead of stepping through every keystroke.
    window.history.replaceState(window.history.state, "", qs ? `?${qs}` : window.location.pathname);
  }, [inPanel, search, view]);

  useEffect(() => { if (menuFor) focusFirstMenuItem(menuRef.current); }, [menuFor]);
  useEffect(() => {
    if (!renamingId) return;
    renameRef.current?.focus();
    renameRef.current?.select();
  }, [renamingId]);

  function retry() {
    setLoading(true);
    setLoadError(false);
    setAttempt(n => n + 1);
  }

  /** Back to the row's ⋯ button, once the menu or the input it replaced is gone. */
  function focusMore(id: string) {
    setTimeout(() => moreRefs.current[id]?.focus(), 0);
  }

  function closeMenu(restoreFocus: boolean) {
    const id = menuFor;
    setMenuFor(null);
    if (restoreFocus && id) focusMore(id);
  }

  /** The name as shown: the placeholder reads "Untitled task", in the chosen language. */
  function shownName(name: string) { return name === PLACEHOLDER_PROJECT_NAME ? tr("Untitled task") : name; }

  function startRename(p: Project) {
    setMenuFor(null);
    setActionError(null);
    renaming.current = p.id;
    setRenameDraft(p.name === PLACEHOLDER_PROJECT_NAME ? "" : p.name);
    setRenamingId(p.id);
  }

  function cancelRename(p: Project) {
    renaming.current = null;
    setRenamingId(null);
    focusMore(p.id);
  }

  /** Enter and blur both land here. The new name shows at once and is put
   *  back if the save fails, with a message saying so. */
  async function commitRename(p: Project, restoreFocus: boolean) {
    if (renaming.current !== p.id) return;
    renaming.current = null;
    setRenamingId(null);
    if (restoreFocus) focusMore(p.id);

    const name = renameDraft.trim();
    if (!name || name === p.name) return;
    setProjects(prev => prev.map(x => x.id === p.id ? { ...x, name } : x));
    try {
      await renameProject(p.id, name);
    } catch {
      setProjects(prev => prev.map(x => x.id === p.id ? { ...x, name: p.name } : x));
      setActionError(tr("\"{name}\" couldn't be renamed. Check your connection and try again.", { name: shownName(p.name) }));
    }
  }

  async function doArchive() {
    const p = confirmArchive;
    if (!p || archiving) return;
    setArchiving(true);
    setActionError(null);
    try {
      // Its consultant goes with it and frees its place (one project = one
      // consultant, meeting 2026-12-04).
      await archiveProjectTogether(p, projects);
      // Kept in the list as archived: the Archived view is where it lives now.
      setProjects(prev => prev.map(x => x.id === p.id ? { ...x, status: "Archived" } : x));
    } catch {
      setActionError(tr("\"{name}\" couldn't be archived. Check your connection and try again.", { name: shownName(p.name) }));
    } finally {
      setArchiving(false);
      setConfirmArchive(null);
    }
  }

  /** A project nobody wrote to. The server clears these (migration 0013); this
   *  only covers the minutes before it does, and never judges before the
   *  messages have been read. */
  const isEmpty = (p: Project) => statsLoaded && !stats[p.id] && p.name === PLACEHOLDER_PROJECT_NAME;
  const real = projects.filter(p => !isEmpty(p));
  const isArchived = (p: Project) => p.status === "Archived";
  const counts: Record<View, number> = {
    active: real.filter(p => !isArchived(p)).length,
    archived: real.filter(isArchived).length,
  };

  const needle = search.trim().toLowerCase();
  const filtered = real
    .filter(p => (view === "archived") === isArchived(p))
    .filter(p => !needle || `${shownName(p.name)} ${p.description ?? ""}`.toLowerCase().includes(needle))
    .sort((x, y) => new Date(y.last_activity_at).getTime() - new Date(x.last_activity_at).getTime());

  return (
    <>
      {confirmArchive && (
        <ConfirmDialog title={tr("Archive project?")} body={tr("\"{name}\" will be moved out of your active projects, together with its consultant. You can restore it in the Agent Dashboard.", { name: shownName(confirmArchive.name) })}
          confirmLabel={tr("Archive")} onConfirm={doArchive}
          onCancel={() => { focusMore(confirmArchive.id); setConfirmArchive(null); }} />
      )}
      <div className="ph" onClick={() => setMenuFor(null)}>
        <header className="ph-head">
          {/* In the panel its own header carries the title. */}
          {!inPanel && <h1 className="ph-title">{tr("Project History")}</h1>}
          <div className="ph-tools">
            <div className="search-box"><IconSearch size={13} />
              <label className="visually-hidden" htmlFor={searchId}>{tr("Search projects")}</label>
              <input id={searchId} type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder={tr("Search projects…")} />
            </div>
            <div className="ph-views" role="tablist" aria-label={tr("Show projects")}>
              {(["active", "archived"] as const).map(v => (
                <button key={v} type="button" role="tab" className="ph-view" aria-selected={view === v}
                  onClick={() => setView(v)}>
                  {tr(v === "active" ? "Active" : "Archived")}
                  <span className="ph-view-n">{counts[v]}</span>
                </button>
              ))}
            </div>
          </div>
        </header>

        {actionError && (
          <div className="load-error" role="alert">
            <IconAlert size={14} />
            <span className="le-text">{actionError}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActionError(null)}>{tr("Dismiss")}</button>
          </div>
        )}

        {loading && <SkeletonRows count={4} />}

        {!loading && loadError && (
          <div className="load-error" role="alert">
            <IconAlert size={14} />
            <span className="le-text">{tr("Your projects couldn't be loaded. Check your connection and try again.")}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={retry}><IconRefresh size={12} />{tr("Retry")}</button>
          </div>
        )}

        {!loading && !loadError && filtered.length === 0 && (
          needle ? (
            <EmptyState title={tr("No project by that name")}
              body={tr("Nothing here matches what you typed. Try a shorter word.")} />
          ) : view === "archived" ? (
            <EmptyState title={tr("Nothing archived")}
              body={tr("Projects you archive wait here, with their consultant, until you restore them.")} />
          ) : (
            <EmptyState title={tr("Nothing here yet")}
              body={tr("Start a task and it turns up here on its own, with everything your consultant produced.")}
              action={<button className="btn btn-hero" onClick={() => { onLeave?.(); router.push("/dashboard"); }}><IconPlus />{tr("New task")}</button>} />
          )
        )}

        {!loading && !loadError && view === "archived" && filtered.length > 0 && (
          <p className="ph-note">{tr("To work on one again, restore its consultant in the Agent Dashboard.")}</p>
        )}

        <div className="ph-list">
          {!loading && !loadError && filtered.map((p, i) => {
            const name = shownName(p.name);
            const isRenaming = renamingId === p.id;
            const menuOpen = menuFor === p.id;
            const menuId = `${uid}-menu-${p.id}`;
            const content = (
              <>
                <span className="ph-body">
                  {isRenaming ? (
                    <input ref={renameRef} className="pr-rename-input" type="text" value={renameDraft}
                      aria-label={tr("Project name")} placeholder={tr("Untitled task")}
                      onChange={e => setRenameDraft(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === "Enter") { e.preventDefault(); commitRename(p, true); }
                        else if (e.key === "Escape") { e.preventDefault(); cancelRename(p); }
                      }}
                      onBlur={() => commitRename(p, false)} />
                  ) : (
                    <span className="ph-name">{name}</span>
                  )}
                  {/* The agent's one-line description, under the name it
                      also gave (Patryk, 2026-10-09). Only when there is one. */}
                  {p.description && <span className="ph-desc">{p.description}</span>}
                </span>
                <span className="ph-when">{tr(agoStr(p.last_activity_at))}</span>
                <span className="ph-open" aria-hidden="true"><IconArrow /></span>
              </>
            );
            return (
              // The row is a link (the whole of it is clickable) with the
              // ⋯ button beside it, not inside it.
              <div key={p.id} className="ph-row row-in" style={{ "--i": i } as React.CSSProperties}>
                {isRenaming
                  ? <div className="ph-link">{content}</div>
                  : <Link href={`/dashboard/project/${p.id}`} className="ph-link" onClick={onLeave}>{content}</Link>}
                {!isRenaming && (
                  <button ref={el => { moreRefs.current[p.id] = el; }} type="button" className="overflow-btn"
                    data-tooltip={tr("More")} aria-label={tr("More actions for {name}", { name })}
                    aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? menuId : undefined}
                    onClick={e => { e.stopPropagation(); setMenuFor(menuOpen ? null : p.id); }}>
                    <IconMore />
                  </button>
                )}
                {menuPhase !== "closed" && (menuFor ?? lastMenuFor) === p.id && (
                  <div ref={menuRef} id={menuId} className={`popover row-menu t-dropdown${phaseClass(menuPhase)}`}
                    data-origin="top-right" role="menu" aria-label={tr("Actions for {name}", { name })}
                    onClick={e => e.stopPropagation()} onKeyDown={e => menuKeyDown(closeMenu)(e)}>
                    <button type="button" role="menuitem" tabIndex={-1} className="mi" onClick={() => startRename(p)}>
                      <IconPencil size={13} />{tr("Rename project")}
                    </button>
                    {!isArchived(p) && (
                      <button type="button" role="menuitem" tabIndex={-1} className="mi"
                        onClick={() => { setMenuFor(null); setConfirmArchive(p); }}>
                        {tr("Archive project")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
