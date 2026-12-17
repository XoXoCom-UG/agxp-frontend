-- AgxP — the questionnaire: follow-up questions instead of an interview (2026-12-15)
--
-- From the team meeting of 2026-12-11: the consultant no longer interviews. The
-- methods are written first, from the prompt, with their assumptions and open
-- points. Then the person gets one questionnaire (single choice, multiple
-- choice or free text, every question optional) that closes exactly those
-- gaps. When it is answered, the project's context is rebuilt from the prompt
-- plus the answers, an evaluation decides whether that is enough or one more
-- short round is needed (three rounds at most), and the methods the answers
-- affect are written again.
--
-- It is one jsonb value on the workflow row, so nothing else changes:
--   { "rounds": [ { "round": 1,
--                   "status": "open" | "reviewing" | "done" | "skipped",
--                   "questions": [ { "id", "label", "kind", "options", "why", "affectedMethods" } ],
--                   "answers": { "<question id>": ["answer", ...] },
--                   "note": "<why it is enough, or what is still unclear>",
--                   "createdAt": "<timestamp>" } ] }
-- null: no questionnaire was made (old projects, or the plan job has not got there yet).
-- { "rounds": [] }: the evaluation found the prompt sufficient, nothing to ask.
--
-- The browser may read it (the workflow row's own select policy, and Realtime,
-- already cover it) and may not write it: answers go through
-- app/api/projects/questionnaire, which checks who is asking. The app reads and
-- writes it tolerantly, so a deployment that runs before this migration only
-- lacks the questionnaire; nothing breaks.
--
-- Nothing is deleted and nothing existing is changed. It can be run more than once.

alter table agxp_project_workflows add column if not exists questionnaire jsonb;

-- Check: one row, data_type jsonb.
select column_name, data_type
  from information_schema.columns
  where table_name = 'agxp_project_workflows' and column_name = 'questionnaire';
