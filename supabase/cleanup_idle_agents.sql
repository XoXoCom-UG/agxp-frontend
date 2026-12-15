-- ============================================================================
-- CLEANUP — keep only the agents that did something (Ana, 2026-10-01).
--
--   * ARCHIVES (does not delete) every agent with no finished document: no
--     Transformation Concept (consultant) and no Change Plan (coach). An
--     archived agent shows up in the "Archived" tab of the dashboard and can be
--     brought back with "Restore". Requires migration 0006_agents_archive.sql
--     to have been run first.
--   * SORTS the remaining ones: an agent without a type (shows up under "Other"
--     in the dashboard, made before types existed) is moved to the role's main
--     type — AI Strategy Consultant / AI Business Analyst — as long as there
--     is still room there (4 at most). Those with the most documents first.
--     If there is no more room, they stay under "Other".
--
-- A "document" is recognized exactly as in the app (lib/message-markers.ts):
-- an agent reply with the [[DOC:]] marker, OR a long one (> 1200
-- characters) built from at least 3 "##" sections.
-- Counts across all users — the SQL Editor sees everything, no RLS.
--
-- Run it in the SQL Editor, in TWO STEPS:
--   1. STEP 1 (preview): changes nothing. The "action" column says what
--      happens to each agent. Look it over.
--   2. STEP 2: remove the "--" in front of it and run it. It does exactly what
--      the preview showed and prints what it archived / moved.
--
-- Nothing is deleted: the agent, the projects, the messages and the documents stay.
-- Agents that are already archived are not touched.
-- ============================================================================

-- ── STEP 1: preview, changes nothing ────────────────────────────────────────
with docs as (
  select a.id, a.type, a.name, a.tagline,
    (select count(*) from agxp_project_messages m
       join agxp_projects p on p.id = m.project_id
       where (p.coach_agent_id = a.id or p.consultant_agent_id = a.id)
         and m.column_type = a.type and m.role = 'assistant'
         and (m.content ~* '\[\[DOC:'
              or (length(m.content) > 1200
                  and (select count(*) from regexp_matches(m.content, '^##\s+\S', 'gn')) >= 3))
    ) as documents
  from agents a
  where a.archived_at is null
),
-- The type catalog, as lib/agent-types.ts has it: an agent's type is its tagline.
types (role, sub, type_name, main) as (values
  ('consultant'::agent_type, 'Strategy & AI transformation', 'AI Strategy Consultant',         true),
  ('consultant'::agent_type, 'Systems & integration',        'Solution Architect',             false),
  ('consultant'::agent_type, 'Roadmap & adoption',           'Digital Transformation Manager', false),
  ('coach'::agent_type,      'Process & requirements',       'AI Business Analyst',            true),
  ('coach'::agent_type,      'Delivery & team flow',         'Agile Coach / Scrum Master',     false),
  ('coach'::agent_type,      'Change & adoption',            'Change Manager',                 false)
),
kept as (
  select d.*, t.type_name from docs d
  left join types t on t.role = d.type and t.sub = d.tagline
  where d.documents > 0
),
room as (
  select t.role, t.sub, t.type_name,
         4 - (select count(*) from kept k where k.type = t.role and k.tagline = t.sub) as free
  from types t where t.main
),
moves as (
  select k.id, r.sub as new_tagline, r.type_name as new_type
  from (select k.*, row_number() over (partition by k.type order by k.documents desc, k.name) as rn
        from kept k where k.type_name is null) k
  join room r on r.role = k.type and k.rn <= r.free
)
select
  case when d.documents = 0     then 'ARCHIVE'
       when mv.id is not null   then 'keep, move to ' || mv.new_type
       when t.type_name is null then 'keep, stays in Other (type full)'
       else                          'keep' end as action,
  d.name, d.type, coalesce(t.type_name, 'Other') as current_type, d.documents, d.id
from docs d
left join types t  on t.role = d.type and t.sub = d.tagline
left join moves mv on mv.id = d.id
order by (d.documents = 0) desc, d.type, d.documents desc, d.name;


-- ── STEP 2: archive and move (only after checking step 1) ──────────────────
-- with docs as (
--   select a.id, a.type, a.name, a.tagline,
--     (select count(*) from agxp_project_messages m
--        join agxp_projects p on p.id = m.project_id
--        where (p.coach_agent_id = a.id or p.consultant_agent_id = a.id)
--          and m.column_type = a.type and m.role = 'assistant'
--          and (m.content ~* '\[\[DOC:'
--               or (length(m.content) > 1200
--                   and (select count(*) from regexp_matches(m.content, '^##\s+\S', 'gn')) >= 3))
--     ) as documents
--   from agents a
--   where a.archived_at is null
-- ),
-- types (role, sub, type_name, main) as (values
--   ('consultant'::agent_type, 'Strategy & AI transformation', 'AI Strategy Consultant',         true),
--   ('consultant'::agent_type, 'Systems & integration',        'Solution Architect',             false),
--   ('consultant'::agent_type, 'Roadmap & adoption',           'Digital Transformation Manager', false),
--   ('coach'::agent_type,      'Process & requirements',       'AI Business Analyst',            true),
--   ('coach'::agent_type,      'Delivery & team flow',         'Agile Coach / Scrum Master',     false),
--   ('coach'::agent_type,      'Change & adoption',            'Change Manager',                 false)
-- ),
-- kept as (
--   select d.*, t.type_name from docs d
--   left join types t on t.role = d.type and t.sub = d.tagline
--   where d.documents > 0
-- ),
-- room as (
--   select t.role, t.sub, t.type_name,
--          4 - (select count(*) from kept k where k.type = t.role and k.tagline = t.sub) as free
--   from types t where t.main
-- ),
-- moves as (
--   select k.id, r.sub as new_tagline, r.type_name as new_type
--   from (select k.*, row_number() over (partition by k.type order by k.documents desc, k.name) as rn
--         from kept k where k.type_name is null) k
--   join room r on r.role = k.type and k.rn <= r.free
-- ),
-- moved as (
--   update agents a set tagline = mv.new_tagline
--   from moves mv where a.id = mv.id
--   returning a.id, a.name, 'moved to ' || mv.new_type as what
-- ),
-- archived as (
--   update agents a set archived_at = now()
--   from docs d where a.id = d.id and d.documents = 0
--   returning a.id, a.name, 'archived' as what
-- )
-- select what, name, id from moved
-- union all
-- select what, name, id from archived
-- order by what, name;
