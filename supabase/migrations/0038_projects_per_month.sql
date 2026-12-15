-- Projects per month, not active projects (Ana, 2026-12-10: "the maximum of
-- projects is per month ... even if we archive the projects, a new one cannot be
-- made in the same month unless the user buys extra tokens").
--
-- The plan's limit is how many NEW projects the account starts in a month: Free 1,
-- Mid 4, Max 15 (the numbers from the meeting of 2026-12-04). The trigger from
-- 0008 (enforce_project_quota) counts those created since the 1st of the month,
-- so archiving gives nothing back; a new one comes on the 1st (or, later, with
-- extra tokens bought).
--
-- Every project has its own consultant, so consultants pile up from one month to
-- the next: the limit on active consultants from 0035/0037 (max_agents,
-- agents_per_type) would stop the second month. The agents_limit trigger is
-- removed; the columns stay, unread.
--
-- The numbers are duplicated from lib/plans.ts (projects, period);
-- lib/plans.test.ts checks this file against them. It can be run more than
-- once.

update agxp_plan_limits set projects = 1, period = 'month' where plan = 'free';
update agxp_plan_limits set projects = 4, period = 'month' where plan = 'mid';
update agxp_plan_limits set projects = 15, period = 'month' where plan = 'max';

drop trigger if exists agents_limit on agents;

-- Check: free 1, mid 4, max 15, all 'month'.
select plan, projects, period from agxp_plan_limits order by projects;
