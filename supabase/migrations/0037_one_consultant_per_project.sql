-- Un proiect = un consultant (sedinta din 2026-12-04, Ana; Patryk: "Projekt und
-- Agent legen wir zusammen"). Fiecare proiect nou primeste consultantul lui, deci
-- numarul de consultanti activi e numarul de proiecte active: Free 1, Mid 4,
-- Max 15 ("10 oder 15", Tudor; numarul exact e inca deschis). La limita, Start
-- intreaba ce proiect se arhiveaza; triggerul din 0035 ramane cel care o impune.
--
-- CERE 0035 (coloana max_agents si triggerul). Fara ea: 42703 column "max_agents"
-- does not exist. Ordinea: 0033, 0034, 0035, 0036, apoi 0037.
--
-- Pe tip, cati in total: un al doilea proiect de acelasi fel are nevoie de al
-- doilea consultant de acel fel. Free si Mid revin astfel si de la valorile lui
-- Max pe care 0015 le pusese cat timp EVERYONE_IS_MAX era pornit.
--
-- Numerele sunt duplicate din lib/plans.ts (maxAgents, agentsPerType):
-- lib/plans.test.ts verifica fisierul acesta fata de ele.

update agxp_plan_limits set max_agents = 1, agents_per_type = 1 where plan = 'free';
update agxp_plan_limits set max_agents = 4, agents_per_type = 4 where plan = 'mid';
update agxp_plan_limits set max_agents = 15, agents_per_type = 15 where plan = 'max';
