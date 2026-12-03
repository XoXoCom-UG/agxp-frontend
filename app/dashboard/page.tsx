"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { NewTaskScreen } from "@/components/layout/new-task-screen";

/*
 * The start screen is New Task itself (Patryk, 2026-09-02) — no project
 * list, no create-project form in between.
 *
 * For a while a returning account landed on a Home splash first ("Two
 * agents. One project." with a Start button). It was removed on request
 * (2026-12-03): one click to get anywhere was one click too many. The way
 * back to earlier work is the bar — Project History and the button to the
 * project you were last in.
 *
 * The logo and New Task (`?new=1`, still accepted) both lead to /dashboard,
 * and both must land on a fresh workspace. The workspace moves the address
 * to /dashboard/project/<id> with history.replaceState once a project exists,
 * so this page stays mounted under a project URL; every arrival back on a
 * bare /dashboard therefore counts as a new visit and remounts the
 * workspace. The key only changes then, so a live stream is never thrown
 * away mid-answer.
 */
export default function DashboardPage() {
  const pathname = usePathname();
  const atStart = pathname === "/dashboard";
  const [visit, setVisit] = useState(0);
  const [wasAtStart, setWasAtStart] = useState(atStart);
  if (atStart !== wasAtStart) {
    setWasAtStart(atStart);
    if (atStart) setVisit(v => v + 1);
  }

  return <NewTaskScreen key={visit} />;
}
