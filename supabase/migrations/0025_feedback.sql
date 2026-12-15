-- AgxP — feedback from testers (2026-10-27)
--
-- Meeting of 2026-10-23: a button through which beta testers tell us what works
-- and what does not, with one clear option — send the conversation too, or not.
-- Conversations can contain business secrets, so by default NOTHING of them
-- leaves.
--
-- Safe to run before or after deploying the code that writes to it.
--
-- As with agxp_reports (0020): a person can INSERT their own rows and nothing
-- else — no select, update, delete. The team reads in the SQL editor:
--
--   select created_at, message, include_conversation, page, length(conversation) as chars
--     from agxp_feedback order by created_at desc;
--
-- `conversation` is a text copy of the project's two conversations, taken by the
-- browser ONLY when the person ticked the box. It stays after the project is
-- deleted (the person sent it, it is not tied to the project) and disappears
-- with the account.

create table if not exists agxp_feedback (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id            uuid references agxp_projects(id) on delete set null,
  message               text not null check (char_length(btrim(message)) between 1 and 2000),
  include_conversation  boolean not null default false,
  conversation          text check (char_length(conversation) <= 100000),
  page                  text check (char_length(page) <= 200),
  created_at            timestamptz not null default now(),
  -- A conversation without the tick does not get in, whoever calls the API directly.
  constraint agxp_feedback_conversation_needs_consent
    check (include_conversation or conversation is null)
);

create index if not exists agxp_feedback_created_idx on agxp_feedback(created_at desc);

alter table agxp_feedback enable row level security;

drop policy if exists agxp_feedback_insert_own on agxp_feedback;
create policy agxp_feedback_insert_own on agxp_feedback for insert to authenticated
  with check (
    user_id = auth.uid()
    -- Only about a project of your own.
    and (
      project_id is null
      or exists (
        select 1 from agxp_projects p
         where p.id = project_id and p.owner_id = auth.uid()
      )
    )
  );

-- A feedback form is also a way to fill a table (with up to 100 KB per row).
-- Twenty a day is far more than anyone honest sends.
create or replace function agxp_feedback_daily_cap() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from agxp_feedback
       where user_id = new.user_id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'You have sent a lot of feedback today. Try again tomorrow.' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists agxp_feedback_daily_cap on agxp_feedback;
create trigger agxp_feedback_daily_cap before insert on agxp_feedback
  for each row execute function agxp_feedback_daily_cap();
