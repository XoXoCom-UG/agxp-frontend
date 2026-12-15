-- AgxP — feedback: the AI judges the severity (2026-10-28)
--
-- Ana, 2026-10-28: the feedback dashboard is ordered by severity, and the AI
-- decides the severity, not the tester. The tester's "serious" tick remains only
-- the trigger of the email (0026).
--
-- Safe to re-run; needs 0025 and 0026 applied first.
--
--   severity         — critical / high / medium / low, written by app/api/feedback/triage
--                      (service role) after a model has read the tester's MESSAGE,
--                      not the conversation.
--   severity_reason  — one short sentence from the model, so the team can see why.
--   triaged_at       — when the assessment started/finished. The route sets it
--                      atomically, so a piece of feedback is assessed only once;
--                      null = not assessed (yet, or it failed) and the panel
--                      shows it as such.
--
-- The team's list already comes ordered: critical, high, medium, low. An
-- unassessed row slots in by the tester's tick (serious = high, otherwise at the
-- end), so that a model that does not answer cannot bury a serious piece of
-- feedback. Same access rule as in 0026: is_team_member() about the CALLER.

alter table agxp_feedback add column if not exists severity text
  check (severity in ('critical','high','medium','low'));
alter table agxp_feedback add column if not exists severity_reason text
  check (char_length(severity_reason) <= 300);
alter table agxp_feedback add column if not exists triaged_at timestamptz;

create index if not exists agxp_feedback_severity_idx on agxp_feedback(severity, created_at desc);

drop function if exists team_feedback();

create function team_feedback()
returns table (
  id                   uuid,
  created_at           timestamptz,
  email                text,
  message              text,
  serious              boolean,
  notified_at          timestamptz,
  severity             text,
  severity_reason      text,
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
           f.severity, f.severity_reason,
           f.include_conversation, coalesce(char_length(f.conversation), 0), f.page, f.project_id
      from agxp_feedback f
      left join auth.users usr on usr.id = f.user_id
     order by
       case
         when f.severity = 'critical' then 0
         when f.severity = 'high'     then 1
         when f.severity = 'medium'   then 2
         when f.severity = 'low'      then 3
         when f.serious               then 1   -- not assessed, but the tester ticked it
         else 4                                -- not assessed
       end,
       f.created_at desc
     limit 300;
end $$;

revoke all on function team_feedback() from public, anon;
grant execute on function team_feedback() to authenticated, service_role;
