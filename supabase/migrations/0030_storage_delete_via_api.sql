-- AgxP — the files of a deleted project go through the Storage API, not SQL (2026-11-03)
--
-- Since March 2026 Supabase has a statement-level trigger on storage.objects that
-- refuses any DELETE from SQL (42501, so 403 through PostgREST), unless the
-- session has storage.allow_delete_query = true. Their reason: a row deleted from
-- SQL leaves the physical file in S3, paid for and without an owner.
--
-- delete_project_files() from 0011 did exactly that, in a BEFORE DELETE trigger
-- on agxp_projects. Their trigger is statement-level, so it fails even when the
-- project has no file at all: since then NO project deletion goes through any
-- more. Concretely, on the live site:
--   * discard_empty_projects() gets a 403 every time History or a project is
--     opened, so empty projects stay, are counted in History and inflate the
--     agents' level;
--   * account deletion (app/api/account/delete) stops at the projects.
--
-- Working around it with set_config('storage.allow_delete_query', ...) would only
-- delete the row and leave the file in S3, which is exactly what their trigger
-- prevents. So our trigger goes away, and the files leave through the Storage API:
--   * account deletion already deleted them that way, before the projects;
--   * the two cleanup functions now return what they deleted, and the browser
--     deletes the <user>/<project>/ folder of each (lib/projects.ts). An empty
--     project can have a file: it is uploaded on attach, before sending.
--
-- Safe to re-run.

drop trigger if exists agxp_projects_files_cleanup on agxp_projects;
drop function if exists delete_project_files();

-- The returned type changes (integer -> uuid[]), so drop + create.
drop function if exists discard_empty_projects(uuid);

create function discard_empty_projects(keep uuid default null)
returns uuid[]
language plpgsql
security invoker
set search_path = public
as $$
declare
  removed uuid[];
begin
  with gone as (
    delete from agxp_projects p
     where p.owner_id = auth.uid()
       and (keep is null or p.id <> keep)
       and p.created_at < now() - interval '2 minutes'
       and not exists (select 1 from agxp_project_messages m where m.project_id = p.id)
    returning p.id
  )
  select coalesce(array_agg(id), '{}') into removed from gone;
  return removed;
end;
$$;

revoke all on function discard_empty_projects(uuid) from public;
grant execute on function discard_empty_projects(uuid) to authenticated;

-- discard_empty_project(target) stays as it is (boolean): the browser already
-- knows which id it asked for, so it deletes the folder when the answer is true.
