# Desktop Packaging & Windows Release Guide (`pmfetoai`)

`apps/web/src-tauri` is configured for **Tauri v2**, bundling the static Next.js export at `apps/web/out` (`"frontendDist": "../out"`) into native Windows installers (`.exe` NSIS and `.msi`).

---

## 1. Environment Variables for Release Builds (No Committed Secrets)

Next.js inlines `NEXT_PUBLIC_*` variables at **build time** when producing `apps/web/out`.

| Variable | Where to set locally | GitHub Actions Secret name | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `apps/web/.env.local` | `NEXT_PUBLIC_SUPABASE_URL` | Project URL (no trailing slash needed) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `apps/web/.env.local` | `NEXT_PUBLIC_SUPABASE_ANON_KEY` *(or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`)* | Supports legacy `eyJ...` JWT and `sb_publishable_...` keys |
| `NEXT_PUBLIC_API_URL` | `apps/web/.env.local` | `NEXT_PUBLIC_API_URL` | Hosted FastAPI base URL (defaults to `http://localhost:8000`) |
| `NEXT_PUBLIC_APP_VERSION` | `apps/web/.env.local` | Auto-derived from `v*` tag | Used by the Desktop Update Banner |

> Never commit `apps/web/.env.local`, `services/api/.env`, `SUPABASE_SERVICE_ROLE_KEY`, or `CONNECTOR_ENCRYPTION_KEY`. Only public client keys (`NEXT_PUBLIC_*`) belong in the desktop bundle.

---

## 2. Local Build Command (Windows)

### Prerequisites
- Node.js 20+
- Rust (`winget install Rustlang.Rustup`) + Visual Studio C++ Build Tools (Desktop development with C++)
- WebView2 Runtime (pre-installed on Windows 10/11)

### Build `.exe` and `.msi`
```powershell
npm ci
npm run typecheck
npm run tauri:build
```

*(Tauri automatically runs `npm run build` inside `apps/web`, producing `apps/web/out` before compiling the native Windows installers.)*

### Optional: Replace Placeholder App Icons
Generate full multi-size Windows/macOS/Linux icons from a square PNG (`>= 512x512`):
```powershell
cd apps/web
npx tauri icon path\to\logo.png
```

---

## 3. Output Bundle Paths (USB / Offline Distribution)

After `npm run tauri:build` finishes, copy either installer onto a USB drive (or share directly):

- **NSIS `.exe` installer (recommended for single-user installs, no admin prompt needed):**
  `apps/web/src-tauri/target/release/bundle/nsis/pmfetoai_<version>_x64-setup.exe`
- **Windows `.msi` installer (for IT/enterprise deployment):**
  `apps/web/src-tauri/target/release/bundle/msi/pmfetoai_<version>_x64_en-US.msi`

Both installers use `webviewInstallMode.type = "downloadBootstrapper"` so Windows 10 machines without WebView2 fetch it automatically (Windows 11 already includes WebView2).

---

## 4. Automated GitHub Releases (`.github/workflows/release-windows.yml`)

1. Add these secrets in **GitHub → Settings → Secrets and variables → Actions**:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` *(or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`)*
   - `NEXT_PUBLIC_API_URL` *(your hosted FastAPI URL, e.g. `https://pmfetoai-api.onrender.com`)*
2. Tag and push a release:
   ```powershell
   git tag v0.1.0
   git push origin v0.1.0
   ```
3. The workflow runs `typecheck` → `next build` → `tauri build --bundles msi,nsis` on `windows-latest`, uploads workflow artifacts, and publishes both `.exe` and `.msi` to the **GitHub Release** for `v0.1.0`.
4. To enable the in-app **Desktop Update Banner**, update `app_settings.latest_desktop_version` (e.g. `0.1.0`) and `app_settings.download_url` (GitHub Release installer link) from `/admin`.

---

## 5. Architecture Recommendation: FastAPI (`services/api`) — Hosted/Remote vs Sidecar

**Recommendation: Keep `services/api` hosted remotely (not bundled as a Tauri sidecar) for multi-tenant `pmfetoai`.**

| Factor | Hosted / Remote FastAPI *(Recommended)* | Bundled Tauri Sidecar (PyInstaller) |
| --- | --- | --- |
| **Security (secrets)** | `CONNECTOR_ENCRYPTION_KEY` & `SUPABASE_SERVICE_ROLE_KEY` stay strictly on the server | **Unsafe for multi-tenant:** shipping server keys inside an `.exe` exposes them to anyone who unpacks the installer |
| **Inbound webhooks** | Public HTTPS URL works for Slack, Discord, WhatsApp Bridge, Jira, Notion, and Custom Webhooks | Localhost cannot receive external webhooks without tunnels |
| **Background Sync Scheduler** | Runs 24/7 even when desktop app is closed | Stops whenever the user closes the desktop app |
| **Installer size & updates** | Tiny installer (~5–10 MB); backend fixes deploy instantly without rebuilding `.exe`/`.msi` | Bloats installer (+50–120 MB) and requires users to reinstall for every API fix |
| **Cost** | Runs cleanly on free tiers (e.g., Render / Fly.io / Koyeb / self-hosted Docker via `services/api/Dockerfile`) | Zero hosting cost, suitable **only** for single-user offline-only apps |

**When to consider a sidecar later:** Only if you ship a strictly offline/local-only edition with zero shared secrets and no inbound webhooks (e.g., local Excel/CSV parsing or local Ollama only).
