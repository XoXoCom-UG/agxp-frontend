# The metrics dashboard (`/metrics`)

For the boss and marketing: accounts, who is active, projects, finished documents, the consultant types chosen, cost. **Totals only**, nothing about any one customer.

## How it is protected (5 layers)

| # | Layer | Where |
|---|---|---|
| 1 | **Cloudflare Access** in front of `/metrics` and `/api/metrics`: only 3 email addresses even reach the page | Cloudflare (step 5 below) |
| 2 | **AgentiX login + mandatory 2FA** (code from an authenticator app); the database requires an `aal2` token | `metrics_mfa_ok()`, [0033](supabase/migrations/0033_metrics_dashboard.sql) |
| 3 | **Separate right** `agxp_metrics_viewers` + confirmed `@xoxocom.net` address (both). It does not give the right to change plans | `is_metrics_viewer()` |
| 4 | **No secret key**: the route reads with the signed-in user's token, not the service role | [app/api/metrics/route.ts](app/api/metrics/route.ts) |
| 5 | **Totals only**, groups under 5 hidden, a **log** of every access (refusals too), a limit per network, `no-store` + `noindex`, hides itself after 15 minutes without activity | `metrics_overview()`, `agxp_metrics_access_log` |

## Setup

1. **Run the migration** in Supabase → SQL editor: the whole file `supabase/migrations/0033_metrics_dashboard.sql`.
2. **2FA enabled in Supabase**: Authentication → Multi-Factor (or Sign In / Providers → MFA) → TOTP *Enabled*. It is on by default; just check.
3. **Grant access** (the boss and marketing must already have an AgentiX account on their `@xoxocom.net` address, confirmed):

   ```sql
   insert into agxp_metrics_viewers (user_id, note)
   select id, 'Tudor' from auth.users where lower(email) = 'tudor@xoxocom.net';
   -- the same for the boss and marketing, with their addresses
   ```

   Check: `select u.email, v.note, is_metrics_viewer(v.user_id) from agxp_metrics_viewers v join auth.users u on u.id = v.user_id;`
   (`false` = the address is not confirmed or not on the domain.)

4. **Locally**: `npm run dev` → <http://localhost:3000/metrics>. The first time a QR code appears: scan it with Google Authenticator / Microsoft Authenticator / 1Password and type the 6 digits. Next time it asks only for the code.

5. **When it goes live — Cloudflare Access** (free up to 50 people; the domain must go through Cloudflare, with the orange cloud):
   - Cloudflare → Zero Trust → Access → Applications → *Add an application* → **Self-hosted**.
   - Domain: the site's domain, path **`metrics`**. Also add a second destination on the same domain, path **`api/metrics`**.
   - Policy: *Allow*, Include → *Emails* → the 3 addresses. Session duration: 8h.
   - Login method: *One-time PIN* (code by email) is enough.
   - Test from a private window: it must first ask for the Cloudflare code, then the AgentiX login, then 2FA.

## How to take someone's access away

```sql
delete from agxp_metrics_viewers where user_id = (select id from auth.users where lower(email) = '...');
```

And remove the address from the Cloudflare policy. The account's 2FA factor stays (it does not get in the way of the rest of the app).

## Who looked

On the page, at the bottom: *Who looked*. Or in the SQL editor:

```sql
select l.at, u.email, l.what, l.outcome
  from agxp_metrics_access_log l left join auth.users u on u.id = l.user_id
 order by l.at desc limit 100;
```

## What is not there yet

- **Traffic on the site** (visits, where they come from): this is not in the database. Next step: Umami hosted by us, without cookies, then added to the CSP (`next.config.ts`).
- **Where accounts come from** (campaigns, UTM): needs the source to be saved at sign-up.
- The page's texts are in English; they are not yet in the DE/EN switch.
