-- Start as a durable flow (Ana, 2026-12-11: "Refactor the Start workflow",
-- "Independent method execution", "Database and persistence").
--
-- Until now Start happened in the browser: it chose a consultant type, started
-- the research and wrote the document from the tab. Close the tab and everything
-- stopped, and the facts lived in localStorage. Now:
--
--   * agxp_project_workflows  — one row per project: what the person wrote
--     (input), the structured context, the validated plan (with version), the
--     execution order, the dynamic consultant's configuration, the missing
--     information, the status.
--   * agxp_project_methods    — each chosen method, with its priority, reason,
--     dependencies, its own status (queued, waiting_for_dependencies,
--     researching, generating, preliminary, completed, failed), the result
--     (the document's sections), what is missing and the error.
--   * agxp_project_research   — what each research agent found, with the
--     source: the facts now live in the database, not in the browser.
--   * agxp_jobs               — the durable queue. Every step (the plan, a
--     piece of research, a method) is a job with a key unique per project, so a
--     repeated Start or a retried job does nothing twice. A job takes a
--     "lease" (locked_until); if the server dies, another worker takes it over
--     after it expires. Tokens, estimated and real cost, duration and the error
--     are written on the job.
--
-- The jobs are run by app/api/jobs/run (lib/job-runner.ts), started immediately
-- by Start and by every finished job, so nothing depends on an open tab.
--
-- Only the service role writes to these tables (the functions below are only
-- for it). A person can read their own (owner_id = auth.uid()), and through
-- Realtime, so the screen updates by itself.
--
-- Nothing is deleted and nothing existing is changed: old projects have no
-- workflow and work as before. It can be run more than once.

-- ── new leases: the plan and the methods ──────────────────────────────────
alter table agxp_ai_leases drop constraint if exists agxp_ai_leases_kind_check;
alter table agxp_ai_leases
  add constraint agxp_ai_leases_kind_check check (kind in ('chat', 'title', 'research', 'plan', 'method'));

-- ── workflow ───────────────────────────────────────────────────────────────
create table if not exists agxp_project_workflows (
  project_id          uuid primary key references agxp_projects(id) on delete cascade,
  owner_id            uuid not null references auth.users(id) on delete cascade,
  idempotency_key     text not null,
  input               jsonb not null,
  status              text not null default 'planning'
                        check (status in ('planning', 'running', 'completed', 'partial', 'failed')),
  context             jsonb,
  plan                jsonb,
  plan_version        integer not null default 0,
  execution           jsonb,
  consultant          jsonb,
  missing_information jsonb not null default '[]'::jsonb,
  error               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  planned_at          timestamptz,
  finished_at         timestamptz,
  unique (owner_id, idempotency_key)
);

-- ── the project's methods ──────────────────────────────────────────────────
create table if not exists agxp_project_methods (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null references agxp_projects(id) on delete cascade,
  owner_id           uuid not null references auth.users(id) on delete cascade,
  method_id          text not null,
  name               text not null,
  position           integer not null default 0,
  priority           text not null check (priority in ('essential', 'supporting')),
  reason             text not null default '',
  supported_decision text not null default '',
  expected_value     text not null default '',
  depends_on         text[] not null default '{}',
  research_agents    text[] not null default '{}',
  status             text not null default 'queued'
                       check (status in ('queued', 'waiting_for_dependencies', 'researching', 'generating',
                                         'preliminary', 'completed', 'failed')),
  sections           jsonb not null default '[]'::jsonb,
  missing            jsonb not null default '[]'::jsonb,
  limitations        jsonb not null default '[]'::jsonb,
  error              text,
  result_version     integer not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  completed_at       timestamptz,
  unique (project_id, method_id)
);
create index if not exists agxp_project_methods_project_idx on agxp_project_methods(project_id);

-- ── the project's research ─────────────────────────────────────────────────
create table if not exists agxp_project_research (
  project_id uuid not null references agxp_projects(id) on delete cascade,
  owner_id   uuid not null references auth.users(id) on delete cascade,
  agent      text not null check (agent in ('competitors', 'market', 'tools', 'regulation')),
  status     text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  questions  jsonb not null default '[]'::jsonb,
  facts      jsonb not null default '[]'::jsonb,
  searches   integer not null default 0,
  error      text,
  updated_at timestamptz not null default now(),
  primary key (project_id, agent)
);

-- ── the job queue ──────────────────────────────────────────────────────────
create table if not exists agxp_jobs (
  id                       uuid primary key default gen_random_uuid(),
  project_id               uuid not null references agxp_projects(id) on delete cascade,
  owner_id                 uuid not null references auth.users(id) on delete cascade,
  key                      text not null,
  kind                     text not null check (kind in ('plan', 'research', 'method')),
  payload                  jsonb not null default '{}'::jsonb,
  depends_on               text[] not null default '{}',
  priority                 smallint not null default 1,
  status                   text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts                 integer not null default 0,
  max_attempts             integer not null default 3,
  run_after                timestamptz not null default now(),
  locked_by                text,
  locked_until             timestamptz,
  last_error               text,
  input_tokens             bigint not null default 0,
  output_tokens            bigint not null default 0,
  cache_read_tokens        bigint not null default 0,
  cache_write_tokens       bigint not null default 0,
  web_searches             integer not null default 0,
  estimated_cost_micro_usd bigint not null default 0,
  cost_micro_usd           bigint not null default 0,
  duration_ms              bigint not null default 0,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  started_at               timestamptz,
  finished_at              timestamptz,
  unique (project_id, key)
);
create index if not exists agxp_jobs_ready_idx on agxp_jobs(status, run_after);
create index if not exists agxp_jobs_project_idx on agxp_jobs(project_id);

-- ── RLS: everyone reads only their own, nobody writes from the browser ────
alter table agxp_project_workflows enable row level security;
alter table agxp_project_methods   enable row level security;
alter table agxp_project_research  enable row level security;
alter table agxp_jobs              enable row level security;

drop policy if exists "workflows_select_own" on agxp_project_workflows;
create policy "workflows_select_own" on agxp_project_workflows for select to authenticated using (owner_id = auth.uid());
drop policy if exists "project_methods_select_own" on agxp_project_methods;
create policy "project_methods_select_own" on agxp_project_methods for select to authenticated using (owner_id = auth.uid());
drop policy if exists "project_research_select_own" on agxp_project_research;
create policy "project_research_select_own" on agxp_project_research for select to authenticated using (owner_id = auth.uid());
drop policy if exists "jobs_select_own" on agxp_jobs;
create policy "jobs_select_own" on agxp_jobs for select to authenticated using (owner_id = auth.uid());

revoke insert, update, delete on agxp_project_workflows, agxp_project_methods, agxp_project_research, agxp_jobs
  from anon, authenticated;
revoke all on agxp_project_workflows, agxp_project_methods, agxp_project_research, agxp_jobs from anon;

-- ── Realtime: the screen sees the methods' status without a refresh ───────
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['agxp_project_workflows', 'agxp_project_methods', 'agxp_project_research'] loop
      if not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ── Start: project, team, workflow and first job, in one transaction ──────
-- Idempotent on (owner, key): a second Start with the same key gets the first
-- one's project, without counting another project in the month. The quota
-- trigger (0008/0038) refuses as before when the month is used up.
create or replace function agxp_start_project(
  p_owner         uuid,
  p_key           text,
  p_input         jsonb,
  p_name          text,
  p_consultant    text,
  p_tagline       text,
  p_coach_name    text,
  p_coach_tagline text,
  p_coach_methods text[]
) returns table (project_id uuid, created boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_project    uuid;
  v_consultant uuid;
  v_coach      uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('agxp_start:' || p_owner::text || ':' || p_key, 0));

  -- The service role has no auth.uid(), so the invite trigger of 0029 lets it
  -- through: the same rule is checked here, for the owner, in the same words.
  if not exists (select 1 from agxp_entitlements e where e.user_id = p_owner) then
    raise exception 'AgentiX is in closed beta. Enter the key you were given to get started.'
      using errcode = 'P0001';
  end if;

  select w.project_id into v_project
    from agxp_project_workflows w where w.owner_id = p_owner and w.idempotency_key = p_key;
  if v_project is not null then
    return query select v_project, false;
    return;
  end if;

  insert into agxp_projects (owner_id, name, status, activity)
    values (p_owner, p_name, 'Planning',
            jsonb_build_array(jsonb_build_object('t', now(), 'd', 'Project started')))
    returning id into v_project;

  insert into agents (type, name, tagline, avatar_placeholder, knowledge_level, created_by)
    values ('consultant', p_consultant, p_tagline, upper(left(p_consultant, 2)), 'New', p_owner)
    returning id into v_consultant;

  select a.id into v_coach from agents a
    where a.created_by = p_owner and a.type = 'coach' and a.archived_at is null
    order by a.created_at limit 1;
  if v_coach is null then
    insert into agents (type, name, tagline, avatar_placeholder, knowledge_level, created_by)
      values ('coach', p_coach_name, p_coach_tagline, upper(left(p_coach_name, 2)), 'New', p_owner)
      returning id into v_coach;
    insert into agent_methods (agent_id, method_id)
      select v_coach, m.id from methods m where m.name = any(p_coach_methods)
      on conflict do nothing;
  end if;

  update agxp_projects
    set consultant_agent_id = v_consultant, coach_agent_id = v_coach, last_activity_at = now()
    where id = v_project;

  insert into agxp_project_workflows (project_id, owner_id, idempotency_key, input)
    values (v_project, p_owner, p_key, p_input);

  insert into agxp_jobs (project_id, owner_id, key, kind, priority)
    values (v_project, p_owner, 'plan', 'plan', 0);

  return query select v_project, true;
end;
$$;

-- ── worker: takes the jobs that are ready to run ──────────────────────────
-- Ready = queued and due, or "running" with an expired lease (its server
-- died). Dependencies must be finished — succeeded OR failed: a failed piece of
-- research does not stop the method, which is written as preliminary.
-- A job that has used up its attempts and stayed stuck is marked failed,
-- together with its method or research, before others are taken.
create or replace function agxp_claim_jobs(p_worker text, p_limit integer, p_lease_seconds integer)
returns setof agxp_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  with dead as (
    update agxp_jobs j
      set status = 'failed', last_error = coalesce(j.last_error, 'The step timed out.'),
          finished_at = now(), updated_at = now(), locked_by = null, locked_until = null
      where j.status = 'running' and j.locked_until < now() and j.attempts >= j.max_attempts
      returning j.project_id, j.kind, j.payload
  ), m as (
    update agxp_project_methods pm
      set status = 'failed', error = 'The step timed out.', updated_at = now()
      from dead d
      where d.kind = 'method' and pm.project_id = d.project_id and pm.method_id = d.payload->>'methodId'
        and pm.status not in ('completed', 'preliminary')
      returning pm.id
  )
  update agxp_project_research r
    set status = 'failed', error = 'The search timed out.', updated_at = now()
    from dead d
    where d.kind = 'research' and r.project_id = d.project_id and r.agent = d.payload->>'agent'
      and r.status <> 'completed';

  return query
  with ready as (
    select j.id from agxp_jobs j
      where ((j.status = 'queued' and j.run_after <= now())
             or (j.status = 'running' and j.locked_until < now()))
        and not exists (
          select 1 from agxp_jobs d
            where d.project_id = j.project_id and d.key = any(j.depends_on)
              and d.status not in ('done', 'failed'))
      order by j.priority, j.created_at
      limit greatest(1, least(p_limit, 20))
      for update skip locked
  ), claimed as (
    update agxp_jobs j
      set status = 'running', attempts = j.attempts + 1, locked_by = p_worker,
          locked_until = now() + make_interval(secs => p_lease_seconds),
          started_at = coalesce(j.started_at, now()), updated_at = now()
      from ready
      where j.id = ready.id
      returning j.*
  )
  select * from claimed;
end;
$$;

-- ── worker: closes a job ──────────────────────────────────────────────────
-- Only the worker that holds it (locked_by) can close it: a late worker does
-- not overwrite what another did after its lease expired.
--   done   — finished
--   failed — finished, no result
--   retry  — once more after p_retry_seconds, if it has attempts left
--   defer  — the account was busy (AI lease): later, without using up an attempt
-- Tokens, cost and duration are ADDED up across attempts.
create or replace function agxp_finish_job(
  p_job uuid, p_worker text, p_outcome text, p_error text, p_retry_seconds integer, p_usage jsonb
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  update agxp_jobs j set
    status = case
      when p_outcome = 'done' then 'done'
      when p_outcome = 'defer' then 'queued'
      when p_outcome = 'retry' and j.attempts < j.max_attempts then 'queued'
      else 'failed' end,
    attempts = case when p_outcome = 'defer' then greatest(0, j.attempts - 1) else j.attempts end,
    run_after = now() + make_interval(secs => greatest(0, coalesce(p_retry_seconds, 0))),
    last_error = case when p_outcome = 'done' then null else coalesce(p_error, j.last_error) end,
    locked_by = null, locked_until = null,
    input_tokens = j.input_tokens + coalesce((p_usage->>'input')::bigint, 0),
    output_tokens = j.output_tokens + coalesce((p_usage->>'output')::bigint, 0),
    cache_read_tokens = j.cache_read_tokens + coalesce((p_usage->>'cacheRead')::bigint, 0),
    cache_write_tokens = j.cache_write_tokens + coalesce((p_usage->>'cacheWrite')::bigint, 0),
    web_searches = j.web_searches + coalesce((p_usage->>'webSearches')::integer, 0),
    estimated_cost_micro_usd = j.estimated_cost_micro_usd + coalesce((p_usage->>'estimated')::bigint, 0),
    cost_micro_usd = j.cost_micro_usd + coalesce((p_usage->>'cost')::bigint, 0),
    duration_ms = j.duration_ms + coalesce((p_usage->>'durationMs')::bigint, 0),
    finished_at = case when p_outcome in ('done', 'failed')
                         or (p_outcome = 'retry' and j.attempts >= j.max_attempts) then now() end,
    updated_at = now()
  where j.id = p_job and j.locked_by = p_worker and j.status = 'running'
  returning j.status into v_status;
  return coalesce(v_status, 'lost');
end;
$$;

-- ── the project's status after every job ──────────────────────────────────
-- running as long as there is something left to do; completed when all methods
-- have a complete result; partial when one failed or is only preliminary; failed
-- only when not even the plan could be made. A failed method does not make the
-- project failed.
create or replace function agxp_refresh_workflow(p_project uuid) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_open    integer;
  v_partial integer;
  v_status  text;
begin
  select count(*) into v_open from agxp_jobs
    where project_id = p_project and status in ('queued', 'running');
  if v_open > 0 then
    update agxp_project_workflows set status = 'running', updated_at = now()
      where project_id = p_project and status in ('completed', 'partial');
    select status into v_status from agxp_project_workflows where project_id = p_project;
    return v_status;
  end if;
  select count(*) into v_partial from agxp_project_methods
    where project_id = p_project and status <> 'completed';
  update agxp_project_workflows
    set status = case when status = 'failed' then 'failed'
                      when plan is null then 'failed'
                      when v_partial > 0 then 'partial' else 'completed' end,
        finished_at = now(), updated_at = now()
    where project_id = p_project and status in ('planning', 'running')
    returning status into v_status;
  if v_status is null then
    select status into v_status from agxp_project_workflows where project_id = p_project;
  end if;
  return v_status;
end;
$$;

revoke all on function agxp_start_project(uuid, text, jsonb, text, text, text, text, text, text[]) from public, anon, authenticated;
revoke all on function agxp_claim_jobs(text, integer, integer) from public, anon, authenticated;
revoke all on function agxp_finish_job(uuid, text, text, text, integer, jsonb) from public, anon, authenticated;
revoke all on function agxp_refresh_workflow(uuid) from public, anon, authenticated;
grant execute on function agxp_start_project(uuid, text, jsonb, text, text, text, text, text, text[]) to service_role;
grant execute on function agxp_claim_jobs(text, integer, integer) to service_role;
grant execute on function agxp_finish_job(uuid, text, text, text, integer, jsonb) to service_role;
grant execute on function agxp_refresh_workflow(uuid) to service_role;

-- Check: four tables with RLS, three in Realtime, four functions.
select c.relname, c.relrowsecurity
  from pg_class c where c.relname in ('agxp_project_workflows', 'agxp_project_methods', 'agxp_project_research', 'agxp_jobs');
select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'agxp_project_%';
select proname from pg_proc where proname in ('agxp_start_project', 'agxp_claim_jobs', 'agxp_finish_job', 'agxp_refresh_workflow');
