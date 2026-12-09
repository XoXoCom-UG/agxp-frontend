import { NextResponse } from "next/server";
import { stripe, stripeKey, priceIds } from "@/lib/stripe-server";
import { priceFromStripe, type PlanPrices } from "@/lib/price-format";

/**
 * What Mid and Max cost, read from Stripe for the plan cards, so the app never
 * shows a price other than the one Checkout charges. Prices are public, so no
 * session is asked for; the ids come from the server's env, never the request.
 *
 * Kept for ten minutes per server instance: the cards open often, prices
 * change rarely, and a price changed in Stripe shows within ten minutes.
 * Without Stripe set up this answers {} and the cards show no price.
 */

const KEEP_MS = 10 * 60_000;
let kept: { at: number; prices: PlanPrices } | null = null;

export async function GET() {
  if (kept && Date.now() - kept.at < KEEP_MS) return NextResponse.json(kept.prices);
  if (!stripeKey()) return NextResponse.json({});

  const ids = priceIds();
  const prices: PlanPrices = {};
  await Promise.all((["mid", "max"] as const).map(async plan => {
    const id = ids[plan];
    if (!id) return;
    try {
      const p = priceFromStripe(await stripe<unknown>("GET", `/prices/${encodeURIComponent(id)}`));
      if (p) prices[plan] = p;
    } catch (err) {
      console.error(`[billing/prices] could not read the ${plan} price:`, err instanceof Error ? err.message : err);
    }
  }));
  // Only a complete answer is kept: a failed read is asked again next time.
  if ((!ids.mid || prices.mid) && (!ids.max || prices.max)) kept = { at: Date.now(), prices };
  return NextResponse.json(prices);
}
