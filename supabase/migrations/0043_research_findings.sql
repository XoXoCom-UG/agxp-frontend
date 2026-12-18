-- Web research driven by the selected methods (2026-12-17, the meeting of
-- 2026-12-11: web search is back on). 0040 already has the room for it: the
-- 'research' lease and job kinds, the 'researching' method status and
-- agxp_project_research (one row per research domain and project). This adds
-- what a finding needs to be traceable and reusable:
--
--   * agxp_research_sources   — one row per web page a search really returned,
--     per project: address, title, publisher (host), when it was retrieved, the
--     page's age when the search tool reports it, the short passage the tool
--     cited. Never a page the model only named: the app keeps a source only
--     when its address was among that run's own search results.
--   * agxp_research_findings  — one claim each, with the questions it answers
--     (question ids from lib/method-metadata.ts), the methods that asked them,
--     its sources, its scope (region, product version, pricing tier), its
--     status (supported_by_source / unverified / estimated / unknown) and
--     whether the person marked it irrelevant. A method is written only from
--     the findings of its own questions, never from the whole table.
--   * agxp_project_research gets the fingerprint of the questions it was run
--     with (a changed project context re-runs only the domains whose questions
--     changed), the run's version (an older run never overwrites a newer one),
--     what was searched for and not found, and the searches it was granted.
--   * A search budget per project, shared by every domain running at once:
--     agxp_take_searches() hands out searches from one counter under a row
--     lock, so parallel jobs can never together exceed it; what a run did not
--     use is given back (agxp_return_searches). The budget itself is a number
--     in lib/research-plan.ts, passed in, so it changes without a migration.
--   * The searches are counted on the account and the project: settle_ai_call
--     gets a 10-argument form with p_searches. Their MONEY was already in
--     p_cost (lib/cost.ts); this only keeps the count.
--
-- Findings and sources are per project and per owner, like everything else:
-- a project's research is never shown to another account. Public facts could be
-- shared across projects later (retrieved_at and freshness are kept for the
-- expiry that would need); nothing here does that.
--
-- Only the service role writes (lib/job-runner.ts, app/api/projects/research);
-- the person reads their own rows, also through Realtime. It can be run more
-- than once.

-- ── the search count on usage ────────────────────────────────────────────────
alter table agxp_usage         add column if not exists web_searches integer not null default 0;
alter table agxp_project_usage add column if not exists web_searches integer not null default 0;

create or replace function settle_ai_call(
  p_lease       uuid,
  p_user        uuid,
  p_period      date,
  p_in          bigint,
  p_out         bigint,
  p_cache_read  bigint,
  p_cache_write bigint,
  p_cost        bigint,
  p_project     uuid,
  p_searches    integer
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform settle_ai_call(p_lease, p_user, p_period, p_in, p_out, p_cache_read, p_cache_write, p_cost, p_project);
  if coalesce(p_searches, 0) > 0 then
    update agxp_usage set web_searches = web_searches + p_searches, updated_at = now()
      where user_id = p_user and period_start = p_period;
    if p_project is not null then
      update agxp_project_usage set web_searches = web_searches + p_searches, updated_at = now()
        where project_id = p_project and user_id = p_user;
    end if;
  end if;
end $$;

revoke all on function settle_ai_call(uuid, uuid, date, bigint, bigint, bigint, bigint, bigint, uuid, integer)
  from public, anon, authenticated;
grant execute on function settle_ai_call(uuid, uuid, date, bigint, bigint, bigint, bigint, bigint, uuid, integer)
  to service_role;

-- ── the research of a domain: what it was run with ──────────────────────────
alter table agxp_project_research add column if not exists fingerprint text;
alter table agxp_project_research add column if not exists run_version integer not null default 0;
alter table agxp_project_research add column if not exists not_found jsonb not null default '[]'::jsonb;
alter table agxp_project_research add column if not exists searches_granted integer not null default 0;
alter table agxp_project_research add column if not exists methods text[] not null default '{}';
alter table agxp_project_research add column if not exists created_at timestamptz not null default now();

-- ── the project's search budget ─────────────────────────────────────────────
alter table agxp_project_workflows add column if not exists searches_reserved integer not null default 0;

-- Grants up to p_want searches from what is left of p_budget, atomically: the
-- update takes the row's lock, so two domains asking at once get the remainder
-- between them, never twice. Returns how many were granted (0 = none left).
create or replace function agxp_take_searches(p_project uuid, p_want integer, p_budget integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reserved integer;
  v_granted  integer;
begin
  select w.searches_reserved into v_reserved
    from agxp_project_workflows w where w.project_id = p_project
    for update;
  if not found then
    return 0;
  end if;
  v_granted := greatest(0, least(coalesce(p_want, 0), coalesce(p_budget, 0) - v_reserved));
  if v_granted > 0 then
    update agxp_project_workflows
      set searches_reserved = v_reserved + v_granted, updated_at = now()
      where project_id = p_project;
  end if;
  return v_granted;
end;
$$;

-- Gives back what a run was granted and did not use.
create or replace function agxp_return_searches(p_project uuid, p_unused integer)
returns void
language sql
security definer
set search_path = public
as $$
  update agxp_project_workflows
    set searches_reserved = greatest(0, searches_reserved - greatest(0, coalesce(p_unused, 0))), updated_at = now()
    where project_id = p_project;
$$;

-- ── sources ─────────────────────────────────────────────────────────────────
create table if not exists agxp_research_sources (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references agxp_projects(id) on delete cascade,
  owner_id      uuid not null references auth.users(id) on delete cascade,
  url           text not null,
  title         text not null default '',
  publisher     text not null default '',
  -- official (the company's or vendor's own site), authority (a regulator or
  -- legislation), media, research, other — decided from the address and the
  -- domain, never from what the page says about itself.
  source_type   text not null default 'other'
                  check (source_type in ('official', 'authority', 'media', 'research', 'other')),
  retrieved_at  timestamptz not null default now(),
  -- The search tool's page_age, as it reports it ("2 weeks ago", a date): kept verbatim.
  published_at  text,
  -- The passage the search tool cited (at most 150 characters, from the API).
  excerpt       text,
  provider      text not null default 'anthropic_web_search',
  created_at    timestamptz not null default now(),
  unique (project_id, url)
);
create index if not exists agxp_research_sources_project_idx on agxp_research_sources(project_id);

-- ── findings ────────────────────────────────────────────────────────────────
create table if not exists agxp_research_findings (
  id               uuid primary key default gen_random_uuid(),
  project_id       uuid not null references agxp_projects(id) on delete cascade,
  owner_id         uuid not null references auth.users(id) on delete cascade,
  agent            text not null check (agent in ('competitors', 'market', 'tools', 'regulation')),
  -- Same claim, same domain = same finding: a retried run updates it instead of adding a second.
  fingerprint      text not null,
  question_ids     text[] not null default '{}',
  method_ids       text[] not null default '{}',
  entity           text,
  attribute        text,
  -- For competitors: a direct competitor, an indirect one, or what customers use instead.
  relation         text check (relation in ('direct', 'indirect', 'substitute')),
  claim            text not null,
  value            text,
  unit             text,
  currency         text,
  geographic_scope text,
  product_version  text,
  pricing_tier     text,
  -- price, market, regulation, company: how fast it goes stale, for a later
  -- reuse across projects (nothing reuses it yet).
  freshness        text not null default 'company'
                     check (freshness in ('price', 'market', 'regulation', 'company')),
  published_at     text,
  retrieved_at     timestamptz not null default now(),
  confidence       text not null default 'low' check (confidence in ('high', 'medium', 'low')),
  status           text not null default 'unverified'
                     check (status in ('supported_by_source', 'unverified', 'estimated', 'unknown')),
  limitations      jsonb not null default '[]'::jsonb,
  source_ids       uuid[] not null default '{}',
  -- The run that wrote it (agxp_project_research.run_version): an older run never overwrites it.
  run_version      integer not null default 0,
  -- The person marked it as not relevant; the methods that used it are written again without it.
  dismissed_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (project_id, agent, fingerprint)
);
create index if not exists agxp_research_findings_project_idx on agxp_research_findings(project_id);

-- ── RLS: everyone reads only their own, nobody writes from the browser ─────
alter table agxp_research_sources  enable row level security;
alter table agxp_research_findings enable row level security;

drop policy if exists "research_sources_select_own" on agxp_research_sources;
create policy "research_sources_select_own" on agxp_research_sources for select to authenticated using (owner_id = auth.uid());
drop policy if exists "research_findings_select_own" on agxp_research_findings;
create policy "research_findings_select_own" on agxp_research_findings for select to authenticated using (owner_id = auth.uid());

revoke insert, update, delete on agxp_research_sources, agxp_research_findings from anon, authenticated;
revoke all on agxp_research_sources, agxp_research_findings from anon;

revoke all on function agxp_take_searches(uuid, integer, integer) from public, anon, authenticated;
revoke all on function agxp_return_searches(uuid, integer) from public, anon, authenticated;
grant execute on function agxp_take_searches(uuid, integer, integer) to service_role;
grant execute on function agxp_return_searches(uuid, integer) to service_role;

-- ── Realtime: the document shows the sources as they arrive ────────────────
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['agxp_research_findings', 'agxp_research_sources'] loop
      if not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- Check: two tables with RLS, the counter, the functions.
select c.relname, c.relrowsecurity from pg_class c where c.relname in ('agxp_research_sources', 'agxp_research_findings');
select column_name from information_schema.columns
  where table_name in ('agxp_usage', 'agxp_project_usage', 'agxp_project_workflows') and column_name in ('web_searches', 'searches_reserved');
select proname, pronargs from pg_proc where proname in ('settle_ai_call', 'agxp_take_searches', 'agxp_return_searches') order by 1, 2;
