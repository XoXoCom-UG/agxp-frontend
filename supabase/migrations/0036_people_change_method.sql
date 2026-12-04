-- AgxP — metoda People & Change (Ana, 2026-12-04)
--
-- Coach-ul a devenit Assistant: nu mai are interviul si documentul lui (Change
-- Plan). Metodele lui trec la consultant, ca O metoda cu trigger, People & Change
-- (lib/method-library.ts, peopleChange): consultantul o foloseste doar cand
-- proiectul schimba felul in care lucreaza oamenii. Toate tipurile de consultant
-- o au, in afara de Change Manager, care are deja toata partea de oameni.
--
-- Pickerul si Prompt Pad-ul leaga un agent de randurile din `methods` dupa NUME,
-- deci numele trebuie sa fie IDENTIC cu cel din TYPE_CATALOG (lib/agent-types.ts);
-- lib/agent-types.test.ts compara fisierul cu catalogul.
--
-- Consultantii existenti primesc metoda si ei, dupa tagline (aceleasi taglines ca
-- in TYPE_CATALOG), ca lista de metode de pe card sa spuna ce face agentul.
--
-- Safe to re-run: un nume care exista deja nu se mai insereaza, o legatura care
-- exista deja nu se dubleaza.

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
