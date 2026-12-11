"use client";

import { useEffect, useState } from "react";
import { PLANS, isPaidPlan } from "@/lib/plans";
import { loadEntitlement } from "@/lib/entitlement";
import { readBilling } from "@/lib/billing";
import { useT } from "@/lib/language";
import { IconCheck, IconX } from "@/components/layout/agxp-icons";

type Note =
  | { kind: "waiting" }
  | { kind: "done"; plan: string }
  | { kind: "slow" }
  | { kind: "cancelled" };

/**
 * Read once per page load and kept: the parameter leaves the address the first
 * time, and an effect that runs again (React's dev double run, or the wrapper
 * mounting its children a second time once the plan has loaded) must still
 * know where the person came from.
 */
let arrived: "success" | "cancelled" | null | undefined;
function arrival(): "success" | "cancelled" | null {
  if (arrived !== undefined) return arrived;
  const url = new URL(window.location.href);
  const said = url.searchParams.get("billing");
  arrived = said === "success" || said === "cancelled" ? said : null;
  if (arrived) {
    url.searchParams.delete("billing");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }
  return arrived;
}

const EVERY_MS = 2_000;
const TRIES = 15;

/**
 * What a person sees on coming back from Stripe Checkout
 * (/dashboard?billing=success or =cancelled, app/api/billing/checkout).
 *
 * The plan does not change when Stripe sends them back: it changes when
 * Stripe's signed webhook arrives, usually a second or two later, sometimes
 * more. So "success" first says the payment went through and that the plan is
 * being switched, asks the database every two seconds, and names the new plan
 * once it is there — refreshing the app's copy of the plan, so the badge and
 * Settings show it without a reload. After thirty seconds it stops asking and
 * says the switch will follow. The parameter is taken out of the address at
 * once, so a reload or a bookmark does not show the note again.
 */
export function BillingReturn() {
  const tr = useT();
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => {
    const said = arrival();
    if (!said) return;

    let alive = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (fn: () => void, ms: number) => { timers.push(setTimeout(() => { if (alive) fn(); }, ms)); };
    const stop = () => { alive = false; timers.forEach(clearTimeout); };

    if (said === "cancelled") {
      // Set from a timer, not in the effect's own body: one render, not two.
      later(() => setNote({ kind: "cancelled" }), 0);
      later(() => setNote(null), 8_000);
      return stop;
    }

    later(() => setNote({ kind: "waiting" }), 0);
    let tries = 0;
    const ask = async () => {
      const billing = await readBilling().catch(() => null);
      if (!alive) return;
      const paid = billing?.status === "active" || billing?.status === "trialing";
      const plan = billing?.plan;
      if (paid && isPaidPlan(plan)) {
        await loadEntitlement(true).catch(() => {});
        if (alive) setNote({ kind: "done", plan: PLANS[plan].label });
        return;
      }
      if (++tries >= TRIES) { setNote({ kind: "slow" }); return; }
      later(() => void ask(), EVERY_MS);
    };
    later(() => void ask(), EVERY_MS / 2);
    return stop;
  }, []);

  if (!note) return null;
  const close = () => setNote(null);
  return (
    <div className="bill-note" data-kind={note.kind} role="status" aria-live="polite">
      {/* No mark when cancelled: an X there would read as a second close button. */}
      {note.kind !== "cancelled" && (
        <span className="bill-note-mark" aria-hidden="true">
          {note.kind === "waiting" ? <span className="spinner" /> : <IconCheck size={14} />}
        </span>
      )}
      <div className="bill-note-text">
        {note.kind === "waiting" && <>
          <b>{tr("Thank you, your payment went through.")}</b>
          <span>{tr("Switching your plan…")}</span>
        </>}
        {note.kind === "done" && <>
          <b>{tr("You're on {plan} now.", { plan: note.plan })}</b>
          <span>{tr("Everything your plan includes is ready to use.")}</span>
        </>}
        {note.kind === "slow" && <>
          <b>{tr("Thank you, your payment went through.")}</b>
          <span>{tr("Your plan switches as soon as Stripe confirms it, usually within a minute. Reload the page if it hasn't.")}</span>
        </>}
        {note.kind === "cancelled" && <>
          <b>{tr("Checkout cancelled.")}</b>
          <span>{tr("Nothing was charged. Your plan stays as it was.")}</span>
        </>}
      </div>
      {note.kind !== "waiting" && (
        <button type="button" className="bill-note-x" onClick={close} aria-label={tr("Close")}><IconX size={13} /></button>
      )}
    </div>
  );
}
