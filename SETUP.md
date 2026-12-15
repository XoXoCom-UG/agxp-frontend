# BI Agent Frontend (Next.js + Vercel)

Complete React frontend for BI Agent, connected to the Modal backend.

## Quick setup

### 1. Clone / unzip

```bash
cd bi_agent_frontend
npm install
```

### 2. Configure the environment variables

Edit `.env.local`:

```env
# Modal API URL (your deployed backend)
NEXT_PUBLIC_API_URL=https://tudor-34926--bi-agent-v3-web.modal.run

# Supabase — the same credentials as in v3
NEXT_PUBLIC_SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

You find the Supabase credentials in: Supabase Dashboard → Project Settings → API.

### 3. Run locally

```bash
npm run dev
```

Open http://localhost:3000

### 4. Deploy to Vercel

```bash
# Install the Vercel CLI if you don't have it
npm i -g vercel

# Deploy
vercel

# When asked:
# - Set up and deploy? Yes
# - Which scope? (your account)
# - Link to existing project? No
# - Project name: bi-agent-frontend
# - In which directory? ./  (leave the default)
```

### 5. Add the env vars on Vercel

In Vercel Dashboard → Project → Settings → Environment Variables:
- `NEXT_PUBLIC_API_URL` = the Modal URL
- `NEXT_PUBLIC_SUPABASE_URL` = the Supabase URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` = the Supabase key

### 6. Update CORS in Modal

Once you know the Vercel URL (e.g. `bi-agent-frontend.vercel.app`), add it in `src/api/routes.py`:

```python
allow_origins=[
    "http://localhost:3000",
    "https://bi-agent-frontend.vercel.app",  # <-- add this
    "https://*.vercel.app",
],
```

Then redeploy Modal: `python -m modal deploy app.py`

## Project structure

```
app/
  page.tsx              # Redirect to /chat or /login
  chat/page.tsx         # Main chat page
  dashboard/page.tsx    # Dashboard (Deck + Roadmap) — TODO
  (auth)/login/page.tsx # Login/Register with Supabase

components/
  layout/
    sidebar.tsx         # Sidebar with projects + conversations
    theme-provider.tsx  # Light/dark mode
  chat/
    message.tsx         # Messages with markdown + choice chips
  concept/              # Transformation Concept panel — TODO

lib/
  api.ts                # All calls to the Modal backend
  supabase.ts           # Supabase client
  auth-context.tsx      # Global auth state
  chat-store.ts         # State management (Zustand)
  utils.ts              # Utilities
```

## What is done vs. what comes next

### ✅ Done
- Login / Register with Supabase
- Sidebar with projects + conversations (expandable)
- Start screen with Chat/Project choice
- Full chat with choice chips and thinking indicator
- Light/dark mode
- Connection to all the Modal API endpoints

### 🚧 TODO (next steps)
- Dashboard page (Deck + Roadmap)
- Transformation Concept panel (the Ist/Ziel table)
- Onboarding modal
- Mobile responsive polish
