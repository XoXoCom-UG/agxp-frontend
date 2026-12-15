# Rework AgXP → consulting software (meeting 2026-11-20, Mural 19.11.)

What Patryk asked for: the app becomes **only consulting software** ("Consulting Software"). The Coach disappears as a separate role (coaching = one consulting method), the user no longer chooses anything ("idiotensicher", Kaizen), and the work screen becomes a **Cockpit**.
Patryk explicitly asked us to think before implementing — that is why the plan is in phases, each deliverable and reversible on its own.

## Architecture decisions (proposed, to be confirmed)

1. **The database stays as it is.** `coach_agent_id`, `agents.type = 'coach'`, `agxp_project_messages.panel` etc. are not renamed. "Assistant" is only the name in the UI. Zero risky migrations, the existing history stays valid.
2. **The 9+2 consultant types stay** (with all the methods from the methods sheet). Only *how the user reaches them* changes: they no longer choose them, they get them based on the prompt and "earn" them through level.
3. **Methods become the central object**, not the interview. The interview stays, but optional.
4. Every new model call goes through `beginAiCall` / `settleAiCall` (budget + lease), as in the chat.

## Phases

### F0 — Positioning and text (no logic changes)
- "Coach" → "Assistant" across the whole UI (tabs, panel, picker, tour, settings, emails). The DE/EN/RO i18n keys are updated at once.
- "Transformation Concept" disappears from the marketing texts (landing, meta description, tour, emails); instead: **"tailored consulting methods"** (Mural sticky: "Bitte Wort Transformation Concept löschen — stattdessen tailored consulting methods — auch ändern auf Websites und Mails"). The Strategy Consultant's document name stays (it is part of the `[[DOC:]]` marker and of the tests).
- "Methods" → "Consulting Methods".
- Open: the "Consulting Software" positioning text on the landing page.

### F1 — Cockpit (right side)
- Right = **Cockpit | Assistant**. The Cockpit shows the consultant's *methods* (not the interview stations), each one clickable *inside* the cockpit (not a new window): click → the consultant discusses the method with the user ("do you want to know anything? how do we change it?").
- A first draft of the methods appears without an interview.
- The interview → an optional "Optimize all methods" button (starts today's interview).
- Design: *very clean*, less colorful than now, no glow effects (Patryk: "noch ein Ticken zu bunt").

### F2 — Prompt Pad (the start screen)
- Replaces the consultant picker. One big field "Type commands to enable your consultant" + three buttons: **Command Prompts** (template directory), **Method Glossary**, **Activate Assistant**.
- The templates = forms with fields (e.g. "IT Projekt Implementierung": Name, Ziel, Mitarbeiter…). More information from the start = fewer tokens in the interview.
- Where the screen sits in the user journey (before login? after the tutorial, before payment?) — **to be decided with Patryk/Anton**; Ana: the "mystery" screen, payment halfway through the work, after you have lost time (FOMO).

### F3 — Automatically created consultant + AI-proposed methods
- New route (e.g. `/api/agent/start`, through the lease): from the prompt → picks the consultant type, creates the agent, proposes the methods needed.
- User without a consultant → "There is no consultant yet" → one is created; user with consultants → "We recommend this consultant / a new toolset for this project".
- The methods' draft is generated in the background while the user confirms the consultant.

### F4 — Levels and specialization ("Pokémon")
- Start from `lib/agent-level.ts` (level 1–5 already exists, only goes up).
- The General Consultant starts at Lvl 1/2; after Lvl 2 it specializes (e.g. Solution Architect Lvl 1) according to what the user uses most. Lvl 1 → the rest of the class's methods (Major); Lvl 2 specialization → the user chooses the methods of one more class (Minor).

### F5 — Agent Dashboard
- At most 1 or 5 agents per plan (today 4 per type, 9+2 types). Bigger cards, filters moved to the left.

### F6 — New roles
- AI Developer, AI Security Engineer (+ "Technical Consultant") with their own methods. The methods come from the methods sheet — **we are waiting for the list from Ana/Patryk**.

## Done so far (2026-11-24, uncommitted)
- Right side: the tabs are called **Cockpit | Assistant** (internal ids unchanged, DB untouched), likewise the pills, tooltips, the header label and the composer placeholder (EN + DE).
- Cockpit: **every method is clickable** → the consultant discusses it (`discussMethodPrompt` in `lib/deliverables.ts`, `controls.discuss`), it does not move the interview (no `[[TOPIC]]`/`[[PROGRESS]]`); in the chat it appears as a discreet "Geöffnet: …" line. New test in `deliverables.test.ts`.
- **F2+F3 (uncommitted, local only):** `components/layout/prompt-pad.tsx` replaces the picker when the project has no consultant: big field, *Command Prompts* (5 templates with fields, `lib/prompt-templates.ts`), *Method Glossary*, *Activate consultant*. `POST /api/agent/start` (`lib/start-plan.ts`, haiku, same lease/limits as `title`, no migration) picks the consultant type + the methods; the answer is validated against the catalog. Then "There is no consultant yet" / "We recommend this consultant" (reuses an existing one of the same type or creates one), **Start** creates the consultant + an Assistant (`lib/start-flow.ts`), sends the text as the first message and opens the chat. Tests: `start-plan.test.ts`, `prompt-templates.test.ts`.
- **Not done yet:** the story texts (landing, tour, home, login, emails, meta) still say "Coach" / "Transformation Concept" — they get rewritten together with F2, so we don't write them twice.

## Order
F0 → F1 → F2+F3 (together: the pad without an auto-consultant makes no sense) → F4 → F5 → F6.
F0 now; F1 right after.
