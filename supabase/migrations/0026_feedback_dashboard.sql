-- AgxP — feedback: "serious problem" + the team panel (2026-10-28)
--
-- Ana, 2026-10-28: a dashboard where all the feedback can be seen, and a box
-- through which the person says it is a serious problem — then an email goes to
-- ana@ and tudor@xoxocom.net (app/api/feedback/alert/route.ts).
--
-- Safe to re-run, and safe whether 0025 was applied before or not (it has to be
-- applied first: this adds to its table).
--
--   serious      — the person ticked "serious problem".
--   notified_at  — when the email went out. The server route sets it, atomically,
--                  ONLY once per row; null on a serious row = the email did not
--                  go out, and the panel shows it.
--
-- The team reads through two functions, not through select policies: like
-- team_usage() (0022), they ask is_team_member about the CALLER. Hiding the
-- panel is a courtesy, the refusal here is the security. The list does NOT carry
-- the conversations (up to 100 KB per row): one is read on request, with
-- team_feedback_conversation().

alter table agxp_feedback add column if not exists serious boolean not null default false;
alter table agxp_feedback add column if not exists notified_at timestamptz;

create index if not exists agxp_feedback_serious_idx on agxp_feedback(created_at desc) where serious;

drop function if exists team_feedback();

create function team_feedback()
returns table (
  id                   uuid,
  created_at           timestamptz,
  email                text,
  message              text,
  serious              boolean,
  notified_at          timestamptz,
  include_conversation boolean,
  conversation_chars   integer,
  page                 text,
  project_id           uuid
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not coalesce(is_team_member(auth.uid()), false) then
    raise exception 'This account cannot see feedback.' using errcode = 'P0001';
  end if;

  return query
    select f.id, f.created_at, usr.email::text, f.message, f.serious, f.notified_at,
           f.include_conversation, coalesce(char_length(f.conversation), 0), f.page, f.project_id
      from agxp_feedback f
      left join auth.users usr on usr.id = f.user_id
     order by f.created_at desc
     limit 300;
end $$;

revoke all on function team_feedback() from public, anon;
grant execute on function team_feedback() to authenticated, service_role;

create or replace function team_feedback_conversation(p_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_text text;
begin
  if not coalesce(is_team_member(auth.uid()), false) then
    raise exception 'This account cannot see feedback.' using errcode = 'P0001';
  end if;

  select f.conversation into v_text from agxp_feedback f where f.id = p_id;
  return v_text;
end $$;

revoke all on function team_feedback_conversation(uuid) from public, anon;
grant execute on function team_feedback_conversation(uuid) to authenticated, service_role;
