-- ===========================================================================
-- AgxP — migrations 0013, 0014, 0015, 0016 in a single file
--
-- Generated from supabase/migrations/. The content is copied from the
-- original files, in order, with ONE SINGLE change, marked in place in 0014:
-- the block with the temporary table is wrapped in a `do $copies$ ... $copies$;`,
-- because the Supabase SQL Editor does not keep a temporary table alive from
-- one statement to the next. The SQL inside is untouched.
--
-- HOW TO RUN
--   Supabase Studio -> SQL Editor -> paste everything -> Run. Only once,
--   in one piece: it is all in one transaction, so either everything goes in
--   or nothing does. If it fails, nothing is left half-applied — send me the error.
--
--   It can be run several times without harm: tables and columns are
--   `if not exists`, functions are `create or replace`, triggers and policies
--   are dropped before being recreated, and the inserts have `on conflict` or
--   `where not exists`. The agent copying in 0014 happens only once:
--   on the second run the set to copy is empty.
--
-- WHAT IT ASSUMES ALREADY EXISTS
--   0001 (agents, skills, methods, agent_methods, agent_projects),
--   0003 (agxp_projects, agxp_project_messages) and 0008 (agxp_plan_limits).
--   It does not depend on 0011 and 0012 — those still have to be checked separately.
--
-- WHAT IS NOT HERE, ON PURPOSE
--   seed.sql — it starts with `delete from agents/methods/skills` and would delete
--   the methods added by 0016 and, by cascade, the agents created by users.
--   URGENT_fix_rls.sql, ensure_policies.sql, fix_create_agent.sql — repairs
--   from before 0014; some of them even weaken the policies that 0014 tightens.
--
-- AFTER RUNNING
--   Check with supabase/health_check.sql, which covers 0013 and 0014.

begin;


-- ---------------------------------------------------------------------------
-- 0013_project_category_and_cleanup.sql
-- ---------------------------------------------------------------------------

-- AgxP — category per project and cleanup of empty projects (2026-10-13)
--
-- Two things from the meeting with Patryk on 9 Oct.:
--
--  1. The project history is sorted and coloured by category. Until now the
--     industry was not stored anywhere: it was read from the [[INDUSTRY:]]
--     markers of the messages, scanning up to 4000 messages every time the
--     history was opened. Now the agent writes it onto the row, once.
--
--  2. A chat opened without a single message must not linger. The row is
--     created when you pick an agent (assignAgent needs a project), so an
--     abandoned start leaves an empty project behind — and, since the trigger
--     from 0008 counts rows, it also leaves it counted against the weekly limit.

alter table agxp_projects add column if not exists category text;

-- No index: filtering and sorting happen on the user's own list, which has
-- dozens of rows, not millions.

-- ── empty projects ──────────────────────────────────────────────────────────
-- security INVOKER, on purpose: the delete goes through the policy
-- agxp_projects_owner_delete (0003), so the caller cannot touch anyone else's
-- projects even if they passed a different `keep`. The cascade to messages and
-- delete_project_files() from 0011 clean up the rest.
--
-- Two conditions besides "no messages":
--   * `keep` — the project currently open on screen, which is empty exactly as
--     long as the user is still typing the first message;
--   * older than 2 minutes — a second tab or another device that has just
--     picked an agent must not have its project pulled out from under it.
create or replace function discard_empty_projects(keep uuid default null)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  removed integer;
begin
  with gone as (
    delete from agxp_projects p
     where p.owner_id = auth.uid()
       and (keep is null or p.id <> keep)
       and p.created_at < now() - interval '2 minutes'
       and not exists (select 1 from agxp_project_messages m where m.project_id = p.id)
    returning 1
  )
  select count(*) into removed from gone;
  return removed;
end;
$$;

revoke all on function discard_empty_projects(uuid) from public;
grant execute on function discard_empty_projects(uuid) to authenticated;

-- ── a single project, when leaving the screen ───────────────────────────────
-- discard_empty_projects above waits 2 minutes, so a start abandoned
-- immediately (you pick an agent, press "New task") would stay until the next
-- cleanup. The workspace screen deletes its own project on exit if it received
-- no message. Also security invoker: it cannot touch anyone else's project.
create or replace function discard_empty_project(target uuid)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  removed integer;
begin
  with gone as (
    delete from agxp_projects p
     where p.id = target
       and p.owner_id = auth.uid()
       and not exists (select 1 from agxp_project_messages m where m.project_id = p.id)
    returning 1
  )
  select count(*) into removed from gone;
  return removed > 0;
end;
$$;

revoke all on function discard_empty_project(uuid) from public;
grant execute on function discard_empty_project(uuid) to authenticated;


-- ---------------------------------------------------------------------------
-- 0014_agents_per_user.sql
-- ---------------------------------------------------------------------------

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
-- NOTE (combined file): the block below is wrapped in a DO.
-- In the Supabase SQL Editor statements do not share the same session,
-- so the temporary table disappeared after the first one ('relation _agent_copies
-- does not exist'). A DO is a SINGLE statement, so it cannot be
-- split. The SQL inside is unchanged, only indented.
do $copies$
begin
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
end
$copies$;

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


-- ---------------------------------------------------------------------------
-- 0015_everyone_max_for_now.sql
-- ---------------------------------------------------------------------------

-- AgxP — all users on Max, until the plans are ready (2026-10-15)
--
-- The app keeps everyone on the Max plan while EVERYONE_IS_MAX in
-- lib/plans.ts is true. The database, however, has its own copy of two limits,
-- in agxp_plan_limits: projects per period (0008) and agents per type (0014).
-- Without the row below, a "free" account would have seen Max in the app and
-- would have been stopped by the trigger at the third project per week or at
-- the second agent of the same type.
--
-- The free and mid rows are raised to max's values. The rows in
-- agxp_entitlements are not touched, so each account keeps its real plan.
--
-- TO GO BACK (when EVERYONE_IS_MAX becomes false), run:
--   update agxp_plan_limits set projects = 3,  period = 'week',  agents_per_type = 1 where plan = 'free';
--   update agxp_plan_limits set projects = 15, period = 'month', agents_per_type = 4 where plan = 'mid';

update agxp_plan_limits l
   set projects        = m.projects,
       period          = m.period,
       agents_per_type = m.agents_per_type
  from agxp_plan_limits m
 where m.plan = 'max' and l.plan in ('free', 'mid');


-- ---------------------------------------------------------------------------
-- 0016_consultant_methods.sql
-- ---------------------------------------------------------------------------

-- AgxP — the methods of the three consultant types (2026-10-16)
--
-- The consultant types are now Strategy Consultant, Solution Architect and
-- Change Manager (lib/agent-types.ts), each with the methods from the method
-- sheet. The picker creates an agent by linking it to the rows of `methods` by
-- NAME (agent-picker-panel.tsx, ConfigureView): if the name does not exist
-- here, the type cannot be created ("None of this type's methods are in the
-- database yet"). Without this migration the new types do not work.
--
-- The names below must be IDENTICAL to those in TYPE_CATALOG.
--
-- is_primary is a property of the method, not of the agent: a primary method
-- shows up in the chips of the agent card and in the dashboard. The three
-- methods every type starts with (Knowledge Check, Lexicon, At a Glance) are
-- secondary, so that the three types do not all look the same.
--
-- The old methods (As-Is/To-Be, Gap-Analyse, ...) stay: the coaches use them.

insert into skills (name, description)
values ('AI Transformation Roadmap', 'From the current state to a plan that can be carried out.')
on conflict (name) do nothing;

with wanted(name, is_primary, description) as (values
  -- core: every consultant type starts with these three
  ('Knowledge Check',               false, 'Three quick questions that set the level of everything that follows.'),
  ('Lexicon',                       false, 'Every foreign term in the document, clustered by topic and explained.'),
  ('At a Glance',                   false, 'The whole case in one table: core problem, description, required knowledge, recommended direction.'),
  -- Strategy Consultant
  ('Gap Analysis + Action Plan',    true,  'Current against desired state per dimension, with the gap and a prioritised action plan.'),
  ('Build / Buy / Partner Matrix',  true,  'Per capability: build it, buy it or partner — scored on cost, time and control.'),
  ('SWOT',                          true,  'Strengths, weaknesses, opportunities and threats of the plan.'),
  ('Market / Opportunity Gaps',     false, 'Market situation against its potential: demand the user does not serve yet.'),
  ('SMART Goals',                   false, 'Goals rewritten until each can be answered with yes or no.'),
  -- Solution Architect
  ('Architecture Overview',         true,  'Components, their responsibility, technology and who they talk to.'),
  ('Tech Stack Decisions (ADR)',    true,  'Architecture decision records: what was decided, the alternatives, why, the consequence.'),
  ('Non-Functional Requirements',   true,  'Performance, scalability, security and availability as measurable requirements.'),
  ('Data & ML Pipeline',            false, 'Stages from data ingest to model serving and monitoring, with tool, frequency and owner.'),
  ('Infrastructure Plan',           false, 'Cloud, on-premises or hybrid per layer, with the technology and the reason.'),
  ('Cost Model (TCO)',              false, 'One-time and monthly costs with assumptions, people time included.'),
  ('Risk Register',                 false, 'Risks with impact, likelihood and mitigation, in the architect''s domain.'),
  -- Change Manager
  ('Stakeholder Map',               true,  'Groups by interest and influence, with stance and how to involve them.'),
  ('Skill-Gap Analysis',            true,  'Skills per group: current against target level and how to close the gap.'),
  ('ADKAR Assessment',              true,  'Awareness, Desire, Knowledge, Ability, Reinforcement per group; finds where the change gets stuck.'),
  ('Role Matrix',                   false, 'How each role changes: today, after the change, and what stays.'),
  ('Training & Communication Plan', false, 'When which group gets which message or training, through which channel, by whom.'),
  ('Adoption KPIs',                 false, 'Usage measures with target, source and deadline.')
)
insert into methods (skill_id, name, is_primary, description)
select s.id, w.name, w.is_primary, w.description
  from wanted w
  cross join (select id from skills where name = 'AI Transformation Roadmap' limit 1) s
 where not exists (select 1 from methods m where m.name = w.name);

-- Consultants that already exist keep working, as the type their tagline names.
-- Their old method links are replaced by the type's own, so the card and the
-- chips show what the agent now actually does. Agents of other types, and every
-- coach, are not touched.
with kinds(sub, method) as (values
  ('strategy & ai transformation', 'Knowledge Check'),
  ('strategy & ai transformation', 'Lexicon'),
  ('strategy & ai transformation', 'At a Glance'),
  ('strategy & ai transformation', 'Gap Analysis + Action Plan'),
  ('strategy & ai transformation', 'Build / Buy / Partner Matrix'),
  ('strategy & ai transformation', 'SWOT'),
  ('strategy & ai transformation', 'Market / Opportunity Gaps'),
  ('strategy & ai transformation', 'SMART Goals'),
  ('systems & integration', 'Knowledge Check'),
  ('systems & integration', 'Lexicon'),
  ('systems & integration', 'At a Glance'),
  ('systems & integration', 'Architecture Overview'),
  ('systems & integration', 'Tech Stack Decisions (ADR)'),
  ('systems & integration', 'Non-Functional Requirements'),
  ('systems & integration', 'Data & ML Pipeline'),
  ('systems & integration', 'Infrastructure Plan'),
  ('systems & integration', 'Cost Model (TCO)'),
  ('systems & integration', 'Risk Register')
),
mine as (
  select a.id as agent_id, lower(trim(a.tagline)) as sub
    from agents a
   where a.type::text = 'consultant'
     and lower(trim(a.tagline)) in ('strategy & ai transformation', 'systems & integration')
),
gone as (
  delete from agent_methods am using mine where am.agent_id = mine.agent_id
  returning am.agent_id
)
insert into agent_methods (agent_id, method_id)
select distinct mine.agent_id, m.id
  from mine
  join kinds k on k.sub = mine.sub
  join methods m on m.name = k.method
on conflict do nothing;

commit;
