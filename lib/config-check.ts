import "server-only";

/**
 * config-check.ts — says out loud what is missing, once, at boot.
 *
 * The dangerous one is SUPABASE_SERVICE_ROLE_KEY. Without it the app does not
 * break: lib/entitlement-server.ts returns null, every account reads as the
 * free plan, and nothing is ever written to agxp_usage. A deployment with no
 * plans and no metering is indistinguishable from a working free tier, and it
 * stays that way until someone thinks to count the rows. So it is named here
 * at startup instead, in the log the person who can fix it already reads.
 *
 * Nothing here reads a value — only whether one is set. A check that printed
 * a key would be worse than the problem it reports.
 */

export interface ConfigFinding {
  key: string;
  /** "fatal" = the feature does not work at all. "silent" = it fails quietly. */
  level: "fatal" | "silent" | "optional";
  consequence: string;
}

const SPEC: ConfigFinding[] = [
  {
    key: "NEXT_PUBLIC_SUPABASE_URL",
    level: "fatal",
    consequence: "No database and no sign-in. Nothing works.",
  },
  {
    key: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    level: "fatal",
    consequence: "No database and no sign-in. Nothing works.",
  },
  {
    key: "ANTHROPIC_API_KEY",
    level: "fatal",
    consequence: "Every message fails with \"The assistant isn't configured\".",
  },
  {
    key: "SUPABASE_SERVICE_ROLE_KEY",
    level: "silent",
    consequence:
      "In production every model call is refused (\"can't check its usage limits\"), and the " +
      "agent's replies can't be saved. Beta keys cannot be redeemed.",
  },
  {
    key: "CRON_SECRET",
    level: "silent",
    consequence:
      "In production no project gets past \"Planning\": the job runner (/api/jobs/run) refuses every " +
      "call, so no plan or method is ever written. Set any long random value, the same in " +
      "Vercel and in supabase/schedule_job_runner.sql.",
  },
  {
    key: "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    level: "optional",
    consequence:
      "No bot check on sign-up and sign-in, so scripted accounts are stopped only by the free " +
      "pool. If CAPTCHA is switched on in Supabase while this is missing, nobody can sign in.",
  },
  {
    key: "RESEND_API_KEY",
    level: "optional",
    consequence: "Invitations can't be emailed. They are still created, to copy by hand.",
  },
  {
    key: "INVITE_FROM",
    level: "optional",
    consequence:
      "Invitations are sent from Resend's sandbox address, which only reaches the " +
      "Resend account owner. Set a sender on a verified domain to reach anyone else.",
  },
  {
    key: "INVITE_TEMPLATE",
    level: "optional",
    consequence:
      "Invitations use the email built into the code. Set a published Resend template " +
      "id or alias to let the copy be edited without a deploy.",
  },
  {
    key: "STRIPE_SECRET_KEY",
    level: "optional",
    consequence: "Nobody can buy a plan: Upgrade answers \"Payments aren't set up yet\". Set by the Vercel Stripe integration.",
  },
  {
    key: "STRIPE_WEBHOOK_SECRET",
    level: "silent",
    consequence:
      "Stripe takes the payment but the plan never changes: the webhook refuses every event. " +
      "Copy the signing secret of the /api/billing/webhook endpoint from the Stripe dashboard.",
  },
  {
    key: "STRIPE_PRICE_MID",
    level: "optional",
    consequence: "The Mid plan can't be bought, and a Mid subscription would be read as free.",
  },
  {
    key: "STRIPE_PRICE_MAX",
    level: "optional",
    consequence: "The Max plan can't be bought, and a Max subscription would be read as free.",
  },
  {
    key: "NEXT_PUBLIC_SENTRY_DSN",
    level: "optional",
    consequence: "No error reports from production. Sentry is wired but has nowhere to send.",
  },
];

/** Every variable that is not set, with what its absence costs. */
export function missingConfig(): ConfigFinding[] {
  return SPEC.filter(f => !process.env[f.key]);
}

/** Which keys are set — booleans only, safe to send to a team-only UI. */
export function configPresence(): Record<string, boolean> {
  return Object.fromEntries(SPEC.map(f => [f.key, !!process.env[f.key]]));
}

/**
 * Called once from instrumentation.ts. Prints nothing when everything is set,
 * so a healthy boot stays quiet and a broken one cannot be scrolled past.
 */
export function reportConfig(): void {
  const missing = missingConfig();
  if (!missing.length) return;

  const worst = missing.some(m => m.level === "fatal") ? "error" : "warn";
  const lines = missing.map(m => `  ${m.key} (${m.level}) — ${m.consequence}`);
  console[worst](
    `[config] ${missing.length} environment variable${missing.length > 1 ? "s are" : " is"} not set:\n` +
      lines.join("\n"),
  );
}
