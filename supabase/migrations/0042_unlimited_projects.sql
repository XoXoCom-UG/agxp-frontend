-- AgxP — unlimited projects for one account, for testing (2026-12-15)
--
-- Ana: "make the projects unlimited for the test account". The plan's limit
-- (Free 1 / Mid 4 / Max 15 new projects a month, 0038) is per PLAN, so the
-- test account would have to be moved to a plan nobody pays for. Instead one
-- flag on the account's entitlement row lifts ONLY the project count; the plan
-- stays what it is, and the cost controls (the monthly budget, the per-account
-- ceiling, the conversation ceiling, the AI leases) are untouched.
--
-- The browser may read the flag (the row's own select policy) and may not
-- write it: there is no write policy, so it is set from the SQL editor only.
--
--   -- Turn it on for the test account (use its email):
--   update agxp_entitlements set unlimited_projects = true
--    where user_id = (select id from auth.users where email = 'TEST-ACCOUNT@example.com');
--
--   -- Turn it off again:
--   update agxp_entitlements set unlimited_projects = false
--    where user_id = (select id from auth.users where email = 'TEST-ACCOUNT@example.com');
--
-- The account needs an agxp_entitlements row (an invited or redeemed account
-- has one); the update reports "UPDATE 0" when it has none.
--
-- It can be run more than once.

alter table agxp_entitlements add column if not exists unlimited_projects boolean not null default false;

create or replace function enforce_project_quota() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan    text;
  v_all     boolean;
  v_limit   integer;
  v_period  text;
  v_start   date;
  v_count   integer;
begin
  -- No entitlement row means the default plan, the same rule the app uses.
  select coalesce(e.plan, 'free'), coalesce(e.unlimited_projects, false) into v_plan, v_all
    from agxp_entitlements e where e.user_id = new.owner_id;
  v_plan := coalesce(v_plan, 'free');

  -- A test account the team marked as unlimited (see the header): no count.
  if coalesce(v_all, false) then
    return new;
  end if;

  select l.projects, l.period into v_limit, v_period
    from agxp_plan_limits l where l.plan = v_plan;
  -- An unknown plan must not hand out unlimited projects.
  if v_limit is null then
    select l.projects, l.period into v_limit, v_period
      from agxp_plan_limits l where l.plan = 'free';
  end if;

  -- Monday for a weekly window, the 1st for a monthly one — the same windows
  -- lib/plans.ts computes, so the browser and the database never disagree
  -- about which week it is. date_trunc('week') is ISO: it starts on Monday.
  if v_period = 'week' then
    v_start := (date_trunc('week', (now() at time zone 'utc')))::date;
  else
    v_start := (date_trunc('month', (now() at time zone 'utc')))::date;
  end if;

  select count(*) into v_count
    from agxp_projects p
    where p.owner_id = new.owner_id
      and p.created_at >= v_start;

  if v_count >= v_limit then
    -- The message reaches the browser as the error text, so it says what
    -- happened in words a user can act on rather than a constraint name.
    raise exception
      'You have used all % projects your plan allows for this %. The allowance resets at the start of the next one.',
      v_limit, v_period
      using errcode = 'P0001';
  end if;

  return new;
end $$;


-- The trigger itself is unchanged (0008): it calls the function above.

-- Check: the accounts that have the flag.
select u.email, e.plan, e.unlimited_projects
  from agxp_entitlements e join auth.users u on u.id = e.user_id
 where e.unlimited_projects;
