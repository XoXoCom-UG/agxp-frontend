-- AgxP — the two simple consultants: General Consultant and Agentics Consultant (2026-10-27)
--
-- Meeting of 2026-10-23 (Patryk): besides the nine professional types there must
-- be a simple type for someone who comes with an idea and does not know the
-- terms. Two types, with few methods (lib/agent-types.ts, lib/mainstream-documents.ts).
--
-- The picker links an agent to the rows in `methods` by NAME
-- (agent-picker-panel.tsx, ConfigureView): if a name is missing here, the type
-- cannot be created ("None of this type's methods are in the database yet"). The
-- names below must be IDENTICAL to those in TYPE_CATALOG; lib/agent-types.test.ts
-- compares the file with the catalog.
--
-- The reused methods (Knowledge Check, Lexicon, At a Glance, Future Headline, SMART
-- Goals, Risk Register, Personas, Competitor Benchmark, Assumption Tests) already
-- exist (0016, 0024) and are not touched; only the four new ones are added here.
-- The types are new, so there are no agents to relink.
--
-- Ana, 2026-10-29: the simplest and most important methods. General Consultant:
-- Idea Check, First Steps Plan, Lexicon, Personas, Competitor Benchmark, Future
-- Headline, SMART Goals, Risk Register, At a Glance (+ Knowledge Check); Agentics
-- Consultant: What the AI Needs, First Small Version, Lexicon, Assumption Tests,
-- Risk Register, At a Glance (+ Knowledge Check).
--
-- Safe to re-run: a name that already exists is not inserted again.

insert into skills (name, description)
values ('AI Transformation Roadmap', 'From the current state to a plan that can be carried out.')
on conflict (name) do nothing;

with wanted(name, is_primary, description) as (values
  ('Idea Check', true,  'Your idea in one sentence: who it is for, which problem it solves, why now and how far it is.'),
  ('First Steps Plan', true,  'Three steps in time, this week, this month and after: who does what, how long, and how you know it worked.'),
  ('What the AI Needs', true,  'The information the AI works with: do you have it, where is it, may you use it, and what is missing.'),
  ('First Small Version', true,  'The smallest version worth trying first: what must be in it, what can wait and what stays out.')
)
insert into methods (skill_id, name, is_primary, description)
select s.id, w.name, w.is_primary, w.description
  from wanted w
  cross join (select id from skills where name = 'AI Transformation Roadmap' limit 1) s
 where not exists (select 1 from methods m where m.name = w.name);
