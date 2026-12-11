"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/language";
import { AgentNav } from "@/components/layout/agent-nav";
import { AgentDashboard } from "@/components/layout/agent-dashboard-view";

/*
 * The Agent Dashboard opens in a panel over the workspace now (Ana,
 * 2026-12-04), from the button in the bar. This page stays for an old link.
 */
export default function AgentDashboardPage() {
  const tr = useT();
  const { token, loading: authLoading } = useAuth();
  const router = useRouter();

  useEffect(() => { if (!authLoading && !token) router.replace("/login"); }, [token, authLoading, router]);

  if (authLoading || !token) return (
    <main className="app app-wait">
      <span className="spinner spinner-lg" aria-hidden="true" />
      <span className="visually-hidden" role="status">{tr("Loading…")}</span>
    </main>
  );

  return (
    <div className="app agx-page">
      <AgentNav />
      <main className="view-root view-enter agx-main" id="main-content" tabIndex={-1}>
        <h1 className="visually-hidden">{tr("Your AI team")}</h1>
        <AgentDashboard />
      </main>
    </div>
  );
}
