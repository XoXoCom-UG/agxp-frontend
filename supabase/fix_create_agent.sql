-- ============================================================================
-- FIX: "new row violates row-level security policy for table \"agents\""
--
-- Run the WHOLE file in the Supabase SQL Editor, in the project rdlvnbvvxdwhydfugddw.
--
-- Why it exists separately from ensure_policies.sql: the SQL Editor runs the
-- whole script as ONE TRANSACTION. If a single statement in the big script
-- fails (a table that does not exist in the old DB), everything is rolled back
-- and the policies for `agents` are never applied — it looks like you ran it,
-- but nothing changed. This file touches only `agents` + `agent_methods`, so
-- there is no reason for it to fail.
-- ============================================================================

-- 0. The column the policy relies on. `create table if not exists` from
--    migration 0001 skips the table if it already exists in the old DB, so the
--    column may be missing.
alter table public.agents add column if not exists created_by uuid references auth.users(id);

-- 1. RLS on (without it, the policies do not matter)
alter table public.agents enable row level security;
alter table public.agent_methods enable row level security;

-- 2. The missing policies — INSERT is the one that blocks "Create Agent"
drop policy if exists "agents_select_authenticated" on public.agents;
create policy "agents_select_authenticated" on public.agents
  for select to authenticated using (created_by = auth.uid());

drop policy if exists "agents_insert_authenticated" on public.agents;
create policy "agents_insert_authenticated" on public.agents
  for insert to authenticated with check (created_by = auth.uid());

drop policy if exists "agent_methods_select_authenticated" on public.agent_methods;
create policy "agent_methods_select_authenticated" on public.agent_methods
  for select to authenticated
  using (exists (select 1 from public.agents a where a.id = agent_id and a.created_by = auth.uid()));

drop policy if exists "agent_methods_insert_authenticated" on public.agent_methods;
create policy "agent_methods_insert_authenticated" on public.agent_methods
  for insert to authenticated
  with check (exists (
    select 1 from public.agents a where a.id = agent_id and a.created_by = auth.uid()
  ));

-- 3. Safety net: even if the app forgets created_by, the DB fills it in
alter table public.agents alter column created_by set default auth.uid();

-- 4. Verification — 4 rows must come out (agents INSERT/SELECT,
--    agent_methods INSERT/SELECT). If they do not, send me what comes out.
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('agents', 'agent_methods')
order by tablename, cmd, policyname;
