-- Proiecte pe luna, nu proiecte active (Ana, 2026-12-10: "maximul de proiecte
-- e pe luna ... chiar si daca arhivam proiectele nu mai poate sa se faca unul
-- nou in aceeasi luna doar daca cumpara userul token uri in plus").
--
-- Limita planului e cate proiecte NOI incepe contul intr-o luna: Free 1, Mid 4,
-- Max 15 (numerele din sedinta de pe 2026-12-04). Triggerul din 0008
-- (enforce_project_quota) le numara pe cele create de la 1 ale lunii, deci
-- arhivarea nu da nimic inapoi; unul nou vine pe 1 (sau, mai tarziu, cu tokeni
-- cumparati in plus).
--
-- Fiecare proiect are consultantul lui, deci consultantii se aduna de la o
-- luna la alta: limita de consultanti activi din 0035/0037 (max_agents,
-- agents_per_type) ar opri luna a doua. Triggerul agents_limit se scoate;
-- coloanele raman, necitite.
--
-- Numerele sunt duplicate din lib/plans.ts (projects, period);
-- lib/plans.test.ts verifica fisierul acesta fata de ele. Se poate rula de
-- mai multe ori.

update agxp_plan_limits set projects = 1, period = 'month' where plan = 'free';
update agxp_plan_limits set projects = 4, period = 'month' where plan = 'mid';
update agxp_plan_limits set projects = 15, period = 'month' where plan = 'max';

drop trigger if exists agents_limit on agents;

-- Verificare: free 1, mid 4, max 15, toate 'month'.
select plan, projects, period from agxp_plan_limits order by projects;
