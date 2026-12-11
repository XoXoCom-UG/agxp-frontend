"use client";

import { useState } from "react";
import { PLANS, upgradeTarget } from "@/lib/plans";
import { useEntitlement } from "@/lib/entitlement";
import { startCheckout } from "@/lib/billing";
import { useT } from "@/lib/language";

/**
 * "Upgrade to Mid" wherever a person meets a limit: the archive window, the
 * monthly project allowance, a conversation at its ceiling. One button so they
 * all behave alike — it says "Opening Stripe…" while the checkout is made (a
 * second or two before the page leaves), and an error stays beside it. Draws
 * nothing on Max, which has nothing above it. Someone already paying is sent
 * to the subscription page instead (lib/billing.ts), never charged twice.
 */
export function UpgradeButton({ className = "btn btn-ghost btn-sm" }: { className?: string }) {
  const tr = useT();
  const { plan } = useEntitlement();
  const next = upgradeTarget(plan.id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!next) return null;
  return (
    <>
      <button type="button" className={className} disabled={busy} aria-busy={busy || undefined}
        onClick={() => {
          setBusy(true);
          setErr(null);
          startCheckout(next).catch((e: Error) => { setErr(e.message); setBusy(false); });
        }}>
        {busy
          ? <><span className="spinner" aria-hidden="true" />{tr("Opening Stripe…")}</>
          : tr("Upgrade to {plan}", { plan: PLANS[next].label })}
      </button>
      {err && <span className="upgrade-err" role="alert">{tr(err)}</span>}
    </>
  );
}
