"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/language";
import { AgentNav } from "@/components/layout/agent-nav";
import { ProjectHistory } from "@/components/layout/project-history";

/*
 * Project History opens in a panel over the workspace now (Ana, 2026-12-04),
 * from the button in the bar. This page stays for an old link or bookmark,
 * and for a view sent to someone: its filters are in the address.
 */

// useSearchParams needs a boundary above it, or the whole route opts out of
// static rendering.
export default function ProjectHistoryPage() {
  return <Suspense fallback={null}><HistoryPage /></Suspense>;
}

function HistoryPage() {
  const { token, loading: authLoading } = useAuth();
  const router = useRouter();
  const tr = useT();
  const query = useSearchParams();

  useEffect(() => { if (!authLoading && !token) router.replace("/login"); }, [token, authLoading, router]);

  if (authLoading || !token) return (
    <main className="app app-wait">
      <span className="spinner spinner-lg" aria-hidden="true" />
      <span className="visually-hidden" role="status">{tr("Loading…")}</span>
    </main>
  );

  return (
    <div className="app">
      <AgentNav />
      <main className="view-root view-enter" id="main-content" tabIndex={-1}>
        <ProjectHistory query={query} />
      </main>
    </div>
  );
}
