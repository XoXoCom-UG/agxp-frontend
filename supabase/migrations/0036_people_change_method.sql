-- AgxP — the People & Change method (Ana, 2026-12-04)
--
-- The Coach became the Assistant: it no longer has its own interview and document
-- (Change Plan). Its methods move to the consultant, as ONE method with a trigger,
-- People & Change (lib/method-library.ts, peopleChange): the consultant uses it
-- only when the project changes the way people work. All consultant types have
-- it, except the Change Manager, which already has the whole people side.
--
-- The picker and the Prompt Pad link an agent to the rows in `methods` by NAME,
-- so the name must be IDENTICAL to the one in TYPE_CATALOG (lib/agent-types.ts);
-- lib/agent-types.test.ts compares the file with the catalog.
--
-- Existing consultants get the method too, by tagline (the same taglines as in
-- TYPE_CATALOG), so the method list on the card says what the agent does.
--
-- Safe to re-run: a name that already exists is not inserted again, a link that
-- already exists is not duplicated.

insert into skills (name, description)
values ('AI Transformation Roadmap', 'From the current state to a plan that can be carried out.')
on conflict (name) do nothing;

with wanted(name, is_primary, description) as (values
  ('People & Change', false, 'Who is affected, what worries them, how they are told and trained, and when each group goes live.')
)
insert into methods (skill_id, name, is_primary, description)
select s.id, w.name, w.is_primary, w.description
  from wanted w
  cross join (select id from skills where name = 'AI Transformation Roadmap' limit 1) s
 where not exists (select 1 from methods m where m.name = w.name);

insert into agent_methods (agent_id, method_id)
select a.id, m.id
  from agents a
  join methods m on m.name = 'People & Change'
 where a.type::text = 'consultant'
   and lower(trim(a.tagline)) in (
     'strategy & ai transformation', 'requirements & processes', 'roadmap & adoption',
     'data & machine learning', 'product & users', 'systems & integration',
     'enterprise it & governance', 'startup tech & shipping',
     'ideas & first steps', 'ai ideas in plain words'
   )
on conflict do nothing;
