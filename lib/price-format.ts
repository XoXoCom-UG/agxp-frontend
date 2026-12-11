/**
 * The price on a plan card, read from Stripe (app/api/billing/prices) so the
 * number shown is the number charged: there is no second copy of it in the
 * code to forget when the price changes in the Stripe Dashboard.
 */

export interface PlanPrice {
  /** In the currency's smallest unit, as Stripe gives it (cents). */
  amount: number;
  /** Stripe's lowercase ISO code, "eur". */
  currency: string;
  interval: "day" | "week" | "month" | "year";
}

export type PlanPrices = Partial<Record<"mid" | "max", PlanPrice>>;

/** "19 €" in German, "€19" in English; cents only when there are any. */
export function formatAmount(p: Pick<PlanPrice, "amount" | "currency">, locale: string): string {
  const whole = p.amount % 100 === 0;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: p.currency.toUpperCase(),
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(p.amount / 100);
}

/** Only what a plan card can show; anything else from Stripe is dropped. */
export function priceFromStripe(raw: unknown): PlanPrice | null {
  const r = raw as { unit_amount?: unknown; currency?: unknown; recurring?: { interval?: unknown } | null } | null;
  if (!r || typeof r.unit_amount !== "number" || typeof r.currency !== "string") return null;
  const interval = r.recurring?.interval;
  if (interval !== "day" && interval !== "week" && interval !== "month" && interval !== "year") return null;
  return { amount: r.unit_amount, currency: r.currency, interval };
}
