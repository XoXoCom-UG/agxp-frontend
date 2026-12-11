"use client";

import { useEffect, useRef, useState } from "react";
import { fetchWorkflow, subscribeWorkflow } from "@/lib/workflow-client";
import { isFinished, type WorkflowView } from "@/lib/workflow-view";

/** While the workflow runs, a read this often even without a Realtime event — Realtime off, or a missed event. */
const FALLBACK_MS = 15_000;

/**
 * The live workflow of one project: read once, then again on every Realtime
 * change (debounced), on focus, and slowly as a fallback while it still runs.
 * `undefined` while the first read is out; `null` for a project without one.
 */
export function useWorkflow(projectId: string | null | undefined): WorkflowView | null | undefined {
  const [view, setView] = useState<WorkflowView | null | undefined>(undefined);
  const last = useRef<WorkflowView | null | undefined>(undefined);

  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    let timer: number | undefined;
    const read = () => {
      fetchWorkflow(projectId)
        .then(v => { if (alive) { last.current = v; setView(v); } })
        .catch(() => { /* kept: the next event or tick reads again */ });
    };
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(read, 300); };
    read();
    const unsubscribe = subscribeWorkflow(projectId, soon);
    const tick = window.setInterval(() => {
      const v = last.current;
      if (v && !isFinished(v.status)) read();
    }, FALLBACK_MS);
    const onFocus = () => read();
    window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.clearInterval(tick);
      window.removeEventListener("focus", onFocus);
      unsubscribe();
    };
  }, [projectId]);

  if (!projectId) return null;
  // A view of the project before this one is not shown while this one is read.
  return view && view.projectId !== projectId ? undefined : view;
}
