-- At most 1 or 5 consultants per plan (meeting 2026-11-20, Patryk: "nur noch
-- eins oder fünf je nach Plan"). The assistant (type = coach) is not counted.
-- The numbers are duplicated from lib/plans.ts (maxAgents): changing a limit
-- means changing it in BOTH places. Written by Ana as 0033; renumbered 0035
-- at the merge with main (0033/0034 taken there) and without raising Free/Mid
-- to Max, because EVERYONE_IS_MAX has been off since 2026-11-20.
alter table agxp_plan_limits add column if not exists max_agents integer not null default 5;
update agxp_plan_limits set max_agents = 1 where plan = 'free';
update agxp_plan_limits set max_agents = 5 where plan in ('mid', 'max');

create or replace function enforce_agent_limit() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan  text;
  v_limit integer;
  v_total integer;
  v_count integer;
begin
  if new.created_by is null then return new; end if;
  if new.archived_at is not null then return new; end if;
  if tg_op = 'UPDATE' and old.archived_at is null then return new; end if;

  select coalesce(e.plan, 'free') into v_plan
    from agxp_entitlements e where e.user_id = new.created_by;
  v_plan := coalesce(v_plan, 'free');

  -- The total number of consultants.
  if new.type = 'consultant' then
    select l.max_agents into v_total from agxp_plan_limits l where l.plan = v_plan;
    if v_total is null then
      select l.max_agents into v_total from agxp_plan_limits l where l.plan = 'free';
    end if;
    select count(*) into v_count
      from agents a
     where a.created_by = new.created_by and a.type = 'consultant'
       and a.archived_at is null and a.id <> new.id;
    if v_count >= v_total then
      raise exception
        'Your plan covers % consultants in all. Archive one to free the place.', v_total
        using errcode = 'P0001';
    end if;
  end if;

  -- How many of the same type (as in 0014).
  select l.agents_per_type into v_limit from agxp_plan_limits l where l.plan = v_plan;
  if v_limit is null then
    select l.agents_per_type into v_limit from agxp_plan_limits l where l.plan = 'free';
  end if;

  select count(*) into v_count
    from agents a
   where a.created_by = new.created_by
     and a.type = new.type
     and a.archived_at is null
     and a.tagline is not distinct from new.tagline
     and a.id <> new.id;

  if v_count >= v_limit then
    raise exception
      'You already have % of this kind of agent, which is what your plan allows. Archive one to free the place.',
      v_count
      using errcode = 'P0001';
  end if;

  return new;
end $$;
