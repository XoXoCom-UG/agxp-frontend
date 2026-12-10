-- Start ca flux durabil (Ana, 2026-12-11: "Refactor the Start workflow",
-- "Independent method execution", "Database and persistence").
--
-- Pana acum Start-ul se intampla in browser: alegea un tip de consultant,
-- pornea cercetarea si scria documentul din tab. Inchis tabul, se oprea tot,
-- iar faptele stateau in localStorage. Acum:
--
--   * agxp_project_workflows  — o linie pe proiect: ce a scris omul (input),
--     contextul structurat, planul validat (cu versiune), ordinea de executie,
--     configuratia consultantului dinamic, informatiile lipsa, starea.
--   * agxp_project_methods    — fiecare metoda aleasa, cu prioritatea,
--     motivul, dependentele, starea ei proprie (queued, waiting_for_
--     dependencies, researching, generating, preliminary, completed, failed),
--     rezultatul (sectiunile documentului), ce lipseste si eroarea.
--   * agxp_project_research   — ce a gasit fiecare agent de cercetare, cu
--     sursa: faptele stau acum in baza de date, nu in browser.
--   * agxp_jobs               — coada durabila. Fiecare pas (planul, o
--     cercetare, o metoda) e un job cu cheie unica pe proiect, deci un Start
--     repetat sau un job reincercat nu face nimic de doua ori. Un job ia un
--     "lease" (locked_until); daca serverul moare, alt worker il preia dupa
--     expirare. Tokenii, costul estimat si cel real, durata si eroarea se
--     scriu pe job.
--
-- Joburile le ruleaza app/api/jobs/run (lib/job-runner.ts), pornit imediat de
-- Start si de fiecare job terminat, iar din minut in minut de un cron
-- (supabase/schedule_job_runner.sql), ca nimic sa nu depinda de un tab deschis.
--
-- Doar service role scrie in tabelele astea (functiile de mai jos sunt doar
-- pentru el). Omul le poate citi pe ale lui (owner_id = auth.uid()), si prin
-- Realtime, ca ecranul sa se actualizeze singur.
--
-- Nimic nu se sterge si nimic existent nu se schimba: proiectele vechi nu au
-- workflow si merg ca inainte. Se poate rula de mai multe ori.

-- ── lease-uri noi: planul si metodele ─────────────────────────────────────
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

-- ── metodele proiectului ───────────────────────────────────────────────────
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

-- ── cercetarea proiectului ─────────────────────────────────────────────────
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

-- ── coada de joburi ────────────────────────────────────────────────────────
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

-- ── RLS: fiecare isi citeste doar ale lui, nimeni nu scrie din browser ────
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

-- ── Realtime: ecranul vede starea metodelor fara refresh ──────────────────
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

-- ── Start: proiect, echipa, workflow si primul job, intr-o tranzactie ─────
-- Idempotent pe (owner, cheie): al doilea Start cu aceeasi cheie primeste
-- proiectul primului, fara sa numere inca un proiect in luna. Triggerul de
-- cota (0008/0038) refuza ca inainte cand luna e folosita.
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

-- ── worker: ia joburile gata de rulat ─────────────────────────────────────
-- Gata = in coada si cu timpul venit, sau "running" cu lease-ul expirat
-- (serverul lui a murit). Dependentele trebuie sa fie terminate — reusite SAU
-- esuate: o cercetare esuata nu opreste metoda, care se scrie preliminar.
-- Un job care si-a epuizat incercarile si a ramas blocat e marcat esuat,
-- impreuna cu metoda sau cercetarea lui, inainte de a lua altele.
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

-- ── worker: inchide un job ────────────────────────────────────────────────
-- Doar workerul care il tine (locked_by) il poate inchide: un worker intarziat
-- nu suprascrie ce a facut altul dupa ce lease-ul i-a expirat.
--   done   — gata
--   failed — gata, fara rezultat
--   retry  — inca o data dupa p_retry_seconds, daca mai are incercari
--   defer  — contul era ocupat (lease AI): mai tarziu, fara sa consume o incercare
-- Tokenii, costul si durata se ADUNA peste incercari.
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

-- ── starea proiectului dupa fiecare job ───────────────────────────────────
-- running cat mai e ceva de facut; completed cand toate metodele au rezultat
-- complet; partial cand una a esuat sau e doar preliminara; failed doar cand
-- nici planul nu s-a putut face. O metoda esuata nu face proiectul esuat.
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

-- Verificare: patru tabele cu RLS, trei in Realtime, patru functii.
select c.relname, c.relrowsecurity
  from pg_class c where c.relname in ('agxp_project_workflows', 'agxp_project_methods', 'agxp_project_research', 'agxp_jobs');
select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'agxp_project_%';
select proname from pg_proc where proname in ('agxp_start_project', 'agxp_claim_jobs', 'agxp_finish_job', 'agxp_refresh_workflow');
