-- AgxP — every user has their own agents (2026-10-15)
--
-- Until now `agents` was a shared catalog: the policy agents_select_authenticated
-- had `using (true)`, so every user saw the seeded agents AND those created by
-- others (names, descriptions). Decided with Ana on 2026-10-15:
--
--   * a user sees only the agents they created; no agent is shared;
--   * a new user starts with no agents: they see the types and create agents
--     from them;
--   * Free: one type per role, one agent per type. Mid and Max: all types,
--     up to 4 agents per type. (lib/plans.ts: agentTypes and agentsPerType;
--     here is only the enforcement copy of the per-type number.)
--
-- What already exists stays with its owner. A project that uses an agent that
-- is not its owner's (a catalog agent, or one created by another user)
-- gets a COPY of the agent, owned by the project's owner, and is moved onto
-- it — the history stays intact. Catalog agents left without projects become
-- invisible to everyone; their rows are not deleted.
--
-- An agent's mascot (its level) lives in the browser and is tied to its id, so
-- a copy starts from scratch; the agent's memory is rebuilt from the user's
-- projects, so it stays.

-- The trigger in step 3 uses archived_at (0006). The column is added here, so
-- 0014 also works on a database where 0006 has not run yet; 0006 stays valid.
alter table agents add column if not exists archived_at timestamptz;

-- ── 1. copies for projects that use someone else's agent ────────────────────
drop table if exists _agent_copies;
create temp table _agent_copies as
select x.owner_id, x.old_id, gen_random_uuid() as new_id
from (
  select p.owner_id, p.consultant_agent_id as old_id from agxp_projects p where p.consultant_agent_id is not null
  union
  select p.owner_id, p.coach_agent_id from agxp_projects p where p.coach_agent_id is not null
) x
join agents a on a.id = x.old_id
where a.created_by is distinct from x.owner_id;

insert into agents (id, type, name, avatar_placeholder, tagline, description, expertise, knowledge_level, created_by)
select c.new_id, a.type, a.name, a.avatar_placeholder, a.tagline, a.description, a.expertise, a.knowledge_level, c.owner_id
from _agent_copies c
join agents a on a.id = c.old_id;

insert into agent_methods (agent_id, method_id)
select c.new_id, am.method_id
from _agent_copies c
join agent_methods am on am.agent_id = c.old_id;

update agxp_projects p
   set consultant_agent_id = c.new_id
  from _agent_copies c
 where p.owner_id = c.owner_id and p.consultant_agent_id = c.old_id;

update agxp_projects p
   set coach_agent_id = c.new_id
  from _agent_copies c
 where p.owner_id = c.owner_id and p.coach_agent_id = c.old_id;

drop table if exists _agent_copies;

-- ── 2. everyone sees only what is theirs ────────────────────────────────────
-- Same policy names as in 0001, so that ensure_policies.sql and
-- fix_create_agent.sql (which recreate them by name) do not bring back `using (true)`.
drop policy if exists "agents_select_authenticated" on agents;
create policy "agents_select_authenticated" on agents
  for select to authenticated using (created_by = auth.uid());

drop policy if exists "agent_methods_select_authenticated" on agent_methods;
create policy "agent_methods_select_authenticated" on agent_methods
  for select to authenticated
  using (exists (select 1 from agents a where a.id = agent_id and a.created_by = auth.uid()));

drop policy if exists "agent_projects_select_authenticated" on agent_projects;
create policy "agent_projects_select_authenticated" on agent_projects
  for select to authenticated
  using (exists (select 1 from agents a where a.id = agent_id and a.created_by = auth.uid()));

-- ── 3. the per-type limit, enforced in the database ─────────────────────────
-- Same idea as for projects (0008): the browser gives the clear message, the
-- database holds the limit. The numbers are duplicated from lib/plans.ts
-- (agentsPerType) and changing a limit means changing it in BOTH places.
alter table agxp_plan_limits add column if not exists agents_per_type integer not null default 4;
update agxp_plan_limits set agents_per_type = 1 where plan = 'free';
update agxp_plan_limits set agents_per_type = 4 where plan in ('mid', 'max');

-- An agent's type is (role, tagline): the tagline is the template's subtitle in
-- lib/agent-types.ts, the only link back to the type. The number of visible
-- TYPES per plan (free: one per role) stays in the app only: agents cost no
-- tokens, so it is not a limit that protects money.
create or replace function enforce_agent_limit() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan  text;
  v_limit integer;
  v_count integer;
begin
  -- Rows without an owner (seed, SQL editor) belong to nobody.
  if new.created_by is null then return new; end if;
  -- Archiving frees a slot; only creating and restoring take one.
  if new.archived_at is not null then return new; end if;
  if tg_op = 'UPDATE' and old.archived_at is null then return new; end if;

  select coalesce(e.plan, 'free') into v_plan
    from agxp_entitlements e where e.user_id = new.created_by;
  v_plan := coalesce(v_plan, 'free');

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

drop trigger if exists agents_limit on agents;
create trigger agents_limit
  before insert or update of archived_at on agents
  for each row execute function enforce_agent_limit();

-- ── 4. a project uses only its owner's agents ───────────────────────────────
-- Hiding agents from lists is not security: without this, a guessed or
-- discovered agent id could be put on someone else's project. After step 1
-- nothing existing breaks the rule.
create or replace function enforce_project_agent_owner() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.consultant_agent_id is not null and not exists (
    select 1 from agents a where a.id = new.consultant_agent_id and a.created_by = new.owner_id
  ) then
    raise exception 'That agent does not belong to you.' using errcode = 'P0001';
  end if;
  if new.coach_agent_id is not null and not exists (
    select 1 from agents a where a.id = new.coach_agent_id and a.created_by = new.owner_id
  ) then
    raise exception 'That agent does not belong to you.' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists agxp_projects_agent_owner on agxp_projects;
create trigger agxp_projects_agent_owner
  before insert or update of consultant_agent_id, coach_agent_id on agxp_projects
  for each row execute function enforce_project_agent_owner();
