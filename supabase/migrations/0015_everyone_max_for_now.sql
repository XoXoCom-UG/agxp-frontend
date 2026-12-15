-- AgxP — all users on Max, until the plans are ready (2026-10-15)
--
-- The app keeps everyone on the Max plan while EVERYONE_IS_MAX in
-- lib/plans.ts is true. The database, however, has its own copy of two limits,
-- in agxp_plan_limits: projects per period (0008) and agents per type (0014).
-- Without the row below, a "free" account would have seen Max in the app and
-- would have been stopped by the trigger at the third project per month or at
-- the second agent of the same type.
--
-- The free and mid rows are raised to max's values. The rows in
-- agxp_entitlements are not touched, so each account keeps its real plan.
--
-- TO GO BACK (when EVERYONE_IS_MAX becomes false), run:
--   update agxp_plan_limits set projects = 3,  period = 'month', agents_per_type = 1 where plan = 'free';
--   update agxp_plan_limits set projects = 15, period = 'month', agents_per_type = 4 where plan = 'mid';

update agxp_plan_limits l
   set projects        = m.projects,
       period          = m.period,
       agents_per_type = m.agents_per_type
  from agxp_plan_limits m
 where m.plan = 'max' and l.plan in ('free', 'mid');
