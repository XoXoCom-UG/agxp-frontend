-- AgxP — only accounts with a key can create anything (2026-10-30)
--
-- Until now the beta gate (components/layout/beta-gate.tsx) was only in the
-- browser, and the chat route refused the model for an account without a key. But
-- agents, projects and messages are written directly from the browser, under RLS,
-- and RLS only asks "is it yours?", not "are you invited?". Anyone who got around
-- the gate (devtools, a request that fails and leaves the screen open, a direct
-- call to Supabase with their own token) could build agents and projects; only
-- the agent's replies did not come.
--
-- Now the database refuses the insert on agents, agxp_projects and
-- agxp_project_messages for an account without a row in agxp_entitlements — the
-- same row that redeem_beta_key() (0009) writes and that lib/entitlement.ts and
-- lib/entitlement-server.ts read. One answer to "is it invited?", in three
-- places.
--
-- The service role (the agent's replies, written by the chat route, 0019) and the
-- SQL editor have no auth.uid(), so they pass: they are not a user signing up on
-- their own.
--
-- WHEN SIGN-UP OPENS (INVITE_ONLY = false in lib/plans.ts), an account without a
-- row means the free plan, not "uninvited" — then run:
--
--   drop trigger if exists agents_invited_only on agents;
--   drop trigger if exists agxp_projects_invited_only on agxp_projects;
--   drop trigger if exists agxp_project_messages_invited_only on agxp_project_messages;
--
-- Safe to re-run.

create or replace function agxp_require_invite() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if not exists (select 1 from agxp_entitlements where user_id = auth.uid()) then
    -- Same text as blocked() in lib/entitlement-server.ts.
    raise exception 'AgentiX is in closed beta. Enter the key you were given to get started.'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists agents_invited_only on agents;
create trigger agents_invited_only
  before insert on agents
  for each row execute function agxp_require_invite();

drop trigger if exists agxp_projects_invited_only on agxp_projects;
create trigger agxp_projects_invited_only
  before insert on agxp_projects
  for each row execute function agxp_require_invite();

drop trigger if exists agxp_project_messages_invited_only on agxp_project_messages;
create trigger agxp_project_messages_invited_only
  before insert on agxp_project_messages
  for each row execute function agxp_require_invite();
