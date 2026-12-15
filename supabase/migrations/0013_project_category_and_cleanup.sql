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
