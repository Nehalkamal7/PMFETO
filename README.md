# pmfetoai

Free-tier, multi-tenant project management desktop application built with:

- **Frontend:** Next.js 15 (App Router, TypeScript, Tailwind CSS, static export for desktop)
- **Desktop Shell:** Tauri v2 (`.exe` / NSIS & `.msi` Windows installers)
- **Backend API:** Python + FastAPI (JWT verification, RLS-forwarded Supabase client, Fernet connector config encryption)
- **Database, Auth & Realtime:** Supabase Free Tier (Postgres + strict RLS + native Realtime on `tasks` and `sync_logs`, **no Ably**)

## Preview

![Command Center Dashboard](docs/showcase-screenshots/01-dashboard.png)

| Kanban Board | Dark Mode | Arabic (RTL) |
| --- | --- | --- |
| ![Kanban Board](docs/showcase-screenshots/07-kanban.png) | ![Dark Mode](docs/showcase-screenshots/06-dashboard-dark.png) | ![Arabic RTL Mode](docs/showcase-screenshots/05-dashboard-rtl.png) |

| Integrations & Connector Hub | Projects & Progress | AI Daily Briefing Studio | Super Admin Console |
| --- | --- | --- | --- |
| ![Integrations & Connector Hub](docs/showcase-screenshots/02-connectors.png) | ![Projects & Progress](docs/showcase-screenshots/03-projects.png) | ![AI Daily Briefing Studio](docs/showcase-screenshots/08-briefing-studio.png) | ![Super Admin Console](docs/showcase-screenshots/04-admin.png) |

> *Preview screenshots populated with fictional demo data (`.example` accounts, no real client data or API keys).*

## Monorepo Structure

```text
pmfetoai/
├── apps/web/                 # Next.js App Router frontend (bilingual EN/AR, Light/Dark)
│   └── src-tauri/            # Tauri v2 desktop shell (.exe / .msi config)
├── services/api/             # FastAPI backend service
├── supabase/
│   ├── config.toml           # Local Supabase config & Tauri redirect URLs
│   ├── migrations/           # Schema, strict RLS policies, triggers, Realtime publication
│   └── seed.sql              # Default app_settings row
└── .env.example              # Environment variable template
```

## Features Included

- **Minimalist monochrome UI** with semantic Light Mode and Dark Mode toggle (anti-flash inline init script).
- **Full bilingual support:** English (LTR) and Arabic (RTL) with instant switcher, mirrored CSS logical properties, and persistence in `localStorage` + `profiles.preferred_lang`.
- **Complete Auth & Onboarding flow:**
  - `/login` — Email + password sign-in
  - `/signup` — Independent user registration (supports both instant session and email confirmation)
  - `/auth/callback` — PKCE email confirmation handler
  - `/onboarding` — Atomic workspace creation via `create_organization_with_owner` RPC + optional starter project
- **Multi-tenant Workspace Dashboard:**
  - `/dashboard` — Overview KPIs, quick add task, live task list
  - `/dashboard/projects` — Create & delete projects
  - `/dashboard/tasks` — Normalized task table with filters & live Supabase Realtime updates
  - `/dashboard/connectors` — Connector registry & live `sync_logs` stream via Supabase Realtime
  - `/dashboard/settings` — Profile, language preference, workspace info & `app_settings` metadata

## 1. Setup Supabase Free Tier

1. Create a free project at https://supabase.com.
2. Open **SQL Editor** and run `supabase/migrations/20261228000001_initial_schema.sql`.
3. Optionally run `supabase/seed.sql`.
4. Under **Authentication → URL Configuration**, add:
   - `http://localhost:3000/auth/callback`
   - `http://tauri.localhost/auth/callback`
   - `https://tauri.localhost/auth/callback`
   - `tauri://localhost/auth/callback`
5. Confirm `tasks` and `sync_logs` are enabled in **Database → Replication** (`supabase_realtime` publication).

## 2. Run the Next.js Frontend

```bash
cp .env.example apps/web/.env.local
# Fill in NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY

npm install
npm run dev
```

Open http://localhost:3000.

## 3. Run the FastAPI Backend

Requires Python 3.11+:

```bash
cd services/api
cp .env.example .env
python -m venv .venv
.venv\Scripts\activate      # Windows
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Run tests:

```bash
pytest
```

## 4. Build the Windows Desktop Installer (`.exe` / `.msi`)

See [docs/DESKTOP_RELEASE.md](docs/DESKTOP_RELEASE.md) for GitHub Releases CI, USB bundle paths, and the hosted vs sidecar architecture recommendation.

Requires Rust (`rustup`), MSVC Build Tools, and WebView2 (included on Windows 10/11):

```bash
npm run tauri:dev      # Desktop dev window
npm run tauri:build    # Generates .msi and NSIS .exe in apps/web/src-tauri/target/release/bundle/
```

## Security Notes

- Every table has **Row Level Security (RLS)** enabled and scoped by `organization_members` / `super_admin`.
- `profiles.role` cannot be escalated by non-super-admins (enforced via trigger).
- `connectors.encrypted_config_json` is encrypted server-side with Fernet inside FastAPI and never returned in plaintext.
- FastAPI forwards the caller's Supabase JWT to PostgREST so Postgres RLS is always enforced.
- `sync_logs.org_id` is derived automatically from `connectors.org_id` via trigger for strict tenant isolation and Realtime filtering.
