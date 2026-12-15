-- One project = one consultant (meeting of 2026-12-04, Ana; Patryk: "Projekt und
-- Agent legen wir zusammen"). Every new project gets its own consultant, so the
-- number of active consultants is the number of active projects: Free 1, Mid 4,
-- Max 15 ("10 oder 15", Tudor; the exact number is still open). At the limit,
-- Start asks which project to archive; the trigger from 0035 remains the one
-- that enforces it.
--
-- REQUIRES 0035 (the max_agents column and the trigger). Without it: 42703 column
-- "max_agents" does not exist. Order: 0033, 0034, 0035, 0036, then 0037.
--
-- Per type, how many in total: a second project of the same kind needs a second
-- consultant of that kind. Free and Mid thereby also come back from the Max
-- values that 0015 had set while EVERYONE_IS_MAX was on.
--
-- The numbers are duplicated from lib/plans.ts (maxAgents, agentsPerType):
-- lib/plans.test.ts checks this file against them.

update agxp_plan_limits set max_agents = 1, agents_per_type = 1 where plan = 'free';
update agxp_plan_limits set max_agents = 4, agents_per_type = 4 where plan = 'mid';
update agxp_plan_limits set max_agents = 15, agents_per_type = 15 where plan = 'max';
