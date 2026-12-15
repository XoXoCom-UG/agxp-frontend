-- AgxP — the metrics dashboard for the boss and marketing (2026-11-19)
--
-- A page (/metrics) that shows how the product is doing: new accounts, who is
-- active, projects, finished documents, which consultant types get chosen, what
-- it costs. Everything here is built to be HARD to read for anyone who should not:
--
--   1. A separate right: agxp_metrics_viewers. It is NOT can_switch_plan — whoever
--      sees the metrics cannot change plans and cannot make keys.
--   2. Two conditions at once, as with the team (0012): the row in
--      agxp_metrics_viewers AND a confirmed @xoxocom.net address. A row added by
--      mistake opens nothing from a private address.
--   3. Mandatory 2FA: the token must be aal2 (a code from the authenticator app,
--      verified in this session). A stolen password is not enough.
--   4. Totals only. No function here returns customer emails, project names or
--      text from conversations. Groups smaller than 5 accounts are hidden
--      ("< 5"), so a filter cannot show who is who.
--   5. Every request is written to agxp_metrics_access_log — refused ones too.
--      The log has no policy: not even those who look at the metrics can delete it.
--
-- Refusals are NOT done with raise exception: a raise would also roll back the
-- log row. The function returns {"refused": "..."} and the route (app/api/metrics)
-- answers 403.
--
-- HOW TO GRANT ACCESS (only from the SQL editor — there is no other way):
--
--   insert into agxp_metrics_viewers (user_id, note)
--   select id, 'boss' from auth.users where lower(email) = 'name@xoxocom.net';
--
-- HOW TO REMOVE IT:   delete from agxp_metrics_viewers where user_id = '...';
-- WHO HAS IT:         select u.email, v.note, v.granted_at, is_metrics_viewer(v.user_id)
--                       from agxp_metrics_viewers v join auth.users u on u.id = v.user_id;
-- WHO HAS LOOKED:     select * from agxp_metrics_access_log order by at desc limit 100;
--
-- Safe to re-run.

-- ── Who is allowed ──────────────────────────────────────────────────────────
create table if not exists agxp_metrics_viewers (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  note       text,
  granted_at timestamptz not null default now()
);

alter table agxp_metrics_viewers enable row level security;
-- No policy: a signed-in account cannot read the list and cannot add itself.

-- ── The log ─────────────────────────────────────────────────────────────────
create table if not exists agxp_metrics_access_log (
  id      bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  at      timestamptz not null default now(),
  what    text not null,
  -- 'ok', 'not_viewer', 'mfa_required'
  outcome text not null
);

create index if not exists agxp_metrics_access_log_at_idx on agxp_metrics_access_log(at desc);
create index if not exists agxp_metrics_access_log_user_idx on agxp_metrics_access_log(user_id, at desc);

alter table agxp_metrics_access_log enable row level security;
-- No policy: it is written only from the functions below, and read only through
-- metrics_access_log() (with the right + 2FA) or from the SQL editor.

-- ── The rule, in one place ──────────────────────────────────────────────────
create or replace function is_metrics_viewer(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
      from agxp_metrics_viewers v
      join auth.users u on u.id = v.user_id
     where v.user_id = p_user
       and u.email_confirmed_at is not null
       and lower(u.email) like '%@xoxocom.net'
  );
$$;

-- Like is_team_member: it takes any uuid, so it is not for customers.
revoke all on function is_metrics_viewer(uuid) from public, anon, authenticated;
grant execute on function is_metrics_viewer(uuid) to service_role;

-- aal2 = the session went through the second factor. The claim comes from the
-- token signed by Supabase, not from what the browser sends.
create or replace function metrics_mfa_ok()
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

revoke all on function metrics_mfa_ok() from public, anon, authenticated;

-- Writes to the log. A refusal is written at most once a minute per account, so
-- an account that keeps clicking in a loop does not fill the table.
create or replace function metrics_log(p_what text, p_outcome text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_outcome <> 'ok' and exists (
    select 1 from agxp_metrics_access_log
     where user_id = auth.uid() and outcome = p_outcome and at > now() - interval '1 minute'
  ) then
    return;
  end if;
  insert into agxp_metrics_access_log (user_id, what, outcome)
  values (auth.uid(), left(p_what, 80), p_outcome);
end $$;

revoke all on function metrics_log(text, text) from public, anon, authenticated;

-- What the page knows in order to decide what to draw: does it have the right?
-- did it pass 2FA? About the CALLER, with no argument — it cannot be aimed at
-- another account.
create or replace function metrics_access()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'viewer', coalesce(is_metrics_viewer(auth.uid()), false),
    'mfa',    metrics_mfa_ok()
  );
$$;

revoke all on function metrics_access() from public, anon;
grant execute on function metrics_access() to authenticated;

-- The gate shared by the data functions. Returns null when it may continue,
-- otherwise the reason for the refusal (already written to the log).
create or replace function metrics_gate(p_what text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return 'not_viewer';
  end if;
  if not coalesce(is_metrics_viewer(auth.uid()), false) then
    perform metrics_log(p_what, 'not_viewer');
    return 'not_viewer';
  end if;
  if not metrics_mfa_ok() then
    perform metrics_log(p_what, 'mfa_required');
    return 'mfa_required';
  end if;
  perform metrics_log(p_what, 'ok');
  return null;
end $$;

revoke all on function metrics_gate(text) from public, anon, authenticated;

-- ── The figures ─────────────────────────────────────────────────────────────
-- p_days: the window of the charts (7..180). p_include_team: false = without the
-- @xoxocom.net accounts, that is only real customers; the cost is always the
-- TOTAL (the money is real no matter who spent it).
--
-- "AgxP account" = an account with a row in agxp_entitlements (it came in with a
-- key). The database is shared with an older application, so auth.users alone
-- would also count its accounts.
--
-- "Finished document" = the first reply with [[DOC:]] in a conversation (project +
-- panel). Regenerations are not counted twice — as in lib/team-stats.ts.
create or replace function metrics_overview(p_days integer default 30, p_include_team boolean default false)
returns jsonb
language plpgsql
-- volatile, not stable: it writes to the log.
security definer
set search_path = public, auth
as $$
declare
  v_refused text;
  v_days    integer := least(greatest(coalesce(p_days, 30), 7), 180);
  v_from    date;
  v_today   date := (now() at time zone 'utc')::date;
  v_month   date := date_trunc('month', now() at time zone 'utc')::date;
  v_k       integer := 5;   -- groups under v_k accounts/projects are hidden
  v_result  jsonb;
begin
  v_refused := metrics_gate('overview:' || v_days || case when p_include_team then ':team' else '' end);
  if v_refused is not null then
    return jsonb_build_object('refused', v_refused);
  end if;

  v_from := v_today - (v_days - 1);

  with
  members as (
    select u.id, u.created_at
      from agxp_entitlements e
      join auth.users u on u.id = e.user_id
     where p_include_team or lower(coalesce(u.email, '')) not like '%@xoxocom.net'
  ),
  projects as (
    select p.id, p.owner_id, p.created_at, p.consultant_agent_id, p.coach_agent_id
      from agxp_projects p
      join members m on m.id = p.owner_id
  ),
  user_msgs as (
    select pr.owner_id, msg.created_at
      from agxp_project_messages msg
      join projects pr on pr.id = msg.project_id
     where msg.role = 'user'
  ),
  docs as (
    select pr.owner_id, min(msg.created_at) as first_at
      from agxp_project_messages msg
      join projects pr on pr.id = msg.project_id
     where msg.role = 'assistant' and msg.content like '%[[DOC:%'
     group by pr.owner_id, msg.project_id, msg.column_type
  ),
  days as (
    select d::date as d from generate_series(v_from, v_today, interval '1 day') d
  ),
  series as (
    select jsonb_agg(jsonb_build_object(
             'd', days.d,
             'accounts', (select count(*) from members m where (m.created_at at time zone 'utc')::date = days.d),
             'projects', (select count(*) from projects p where (p.created_at at time zone 'utc')::date = days.d),
             'messages', (select count(*) from user_msgs um where (um.created_at at time zone 'utc')::date = days.d),
             'docs',     (select count(*) from docs dc where (dc.first_at at time zone 'utc')::date = days.d),
             'active',   (select count(distinct um.owner_id) from user_msgs um where (um.created_at at time zone 'utc')::date = days.d)
           ) order by days.d) as s
      from days
  ),
  types as (
    select lower(trim(coalesce(a.tagline, ''))) as tagline, count(*) as n
      from projects p
      join agents a on a.id = p.consultant_agent_id
     group by 1
  ),
  plans as (
    select coalesce(e.plan, 'free') as plan, count(*) as n
      from members m
      left join agxp_entitlements e on e.user_id = m.id
     group by 1
  ),
  returning_users as (
    select owner_id
      from user_msgs
     where created_at >= now() - interval '30 days'
     group by owner_id
    having count(distinct (created_at at time zone 'utc')::date) >= 2
  )
  select jsonb_build_object(
    'generated_at', now(),
    'days', v_days,
    'include_team', p_include_team,
    'min_group', v_k,
    'totals', jsonb_build_object(
      'accounts',          (select count(*) from members),
      'accounts_in_range', (select count(*) from members where (created_at at time zone 'utc')::date >= v_from),
      'projects',          (select count(*) from projects),
      'projects_in_range', (select count(*) from projects where (created_at at time zone 'utc')::date >= v_from),
      'messages_in_range', (select count(*) from user_msgs where (created_at at time zone 'utc')::date >= v_from),
      'docs',              (select count(*) from docs),
      'docs_in_range',     (select count(*) from docs where (first_at at time zone 'utc')::date >= v_from),
      'active_7',          (select count(distinct owner_id) from user_msgs where created_at >= now() - interval '7 days'),
      'active_30',         (select count(distinct owner_id) from user_msgs where created_at >= now() - interval '30 days'),
      'returning_30',      (select count(*) from returning_users)
    ),
    'funnel', jsonb_build_object(
      'accounts',      (select count(*) from members),
      'with_project',  (select count(distinct owner_id) from projects),
      'with_message',  (select count(distinct owner_id) from user_msgs),
      'with_doc',      (select count(distinct owner_id) from docs)
    ),
    'series', (select s from series),
    -- Under v_k: the number does not leave the database, only "small".
    'consultant_types', coalesce((
      select jsonb_agg(case when n >= v_k
                            then jsonb_build_object('tagline', tagline, 'n', n)
                            else jsonb_build_object('tagline', tagline, 'n', null, 'small', true) end
                       order by n desc)
        from types), '[]'::jsonb),
    'plans', coalesce((
      select jsonb_agg(case when n >= v_k
                            then jsonb_build_object('plan', plan, 'n', n)
                            else jsonb_build_object('plan', plan, 'n', null, 'small', true) end
                       order by n desc)
        from plans), '[]'::jsonb),
    'beta_keys', (
      select jsonb_build_object(
               'keys', count(*),
               'seats_used', coalesce(sum(used_count), 0),
               'seats_total', coalesce(sum(max_uses), 0))
        from agxp_beta_keys),
    -- Money: all accounts, per calendar month (agxp_usage keeps one month per row).
    'cost', jsonb_build_object(
      'month_micro_usd',      (select coalesce(sum(cost_micro_usd), 0) from agxp_usage where period_start >= v_month),
      'last_month_micro_usd', (select coalesce(sum(cost_micro_usd), 0) from agxp_usage
                                where period_start >= (v_month - interval '1 month')::date and period_start < v_month),
      'free_pool_micro_usd',  month_spend_free_micro_usd(),
      'requests_month',       (select coalesce(sum(requests), 0) from agxp_usage where period_start >= v_month),
      'by_month', coalesce((
        select jsonb_agg(jsonb_build_object('month', m, 'micro_usd', c) order by m)
          from (select date_trunc('month', period_start)::date as m, sum(cost_micro_usd) as c
                  from agxp_usage
                 where period_start >= (v_month - interval '5 months')::date
                 group by 1) x), '[]'::jsonb)
    )
  ) into v_result;

  return v_result;
end $$;

revoke all on function metrics_overview(integer, boolean) from public, anon;
grant execute on function metrics_overview(integer, boolean) to authenticated;

-- Who has looked, the last 100. The email appears only for those with the right;
-- a refused account appears as "another account" — a customer who happened to hit
-- the address does not become a name on marketing's screen.
create or replace function metrics_access_log()
returns jsonb
language plpgsql
-- volatile, not stable: it writes to the log.
security definer
set search_path = public, auth
as $$
declare
  v_refused text;
begin
  v_refused := metrics_gate('access_log');
  if v_refused is not null then
    return jsonb_build_object('refused', v_refused);
  end if;

  return jsonb_build_object('rows', coalesce((
    select jsonb_agg(jsonb_build_object(
             'at', l.at,
             'who', case when v.user_id is not null then u.email else null end,
             'what', l.what,
             'outcome', l.outcome) order by l.at desc)
      from (select * from agxp_metrics_access_log order by at desc limit 100) l
      left join agxp_metrics_viewers v on v.user_id = l.user_id
      left join auth.users u on u.id = l.user_id), '[]'::jsonb));
end $$;

revoke all on function metrics_access_log() from public, anon;
grant execute on function metrics_access_log() to authenticated;
