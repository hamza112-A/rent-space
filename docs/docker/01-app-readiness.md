# Phase 1: App Readiness

## Context

Containers expose assumptions that a PaaS hides: the orchestrator needs a truthful health signal, `docker stop` sends `SIGTERM` and kills after a grace period, the image must not hardcode a hostname, and the SPA bundle must not hardcode an API URL. This phase makes the minimum code changes so later phases can containerize the app without workarounds. No Docker files are written here, and the current Vercel + Render deployment must keep working after every step.

## Current State

See findings A1–A3, A6–A11 in [00-overview.md](00-overview.md):

- `PORT` defaults to `3001` in `server.js`, `5000` in the frontend fallback.
- `/health` returns 200 regardless of database state (used by Render and `keep-alive.yml`).
- Two competing `SIGINT` handlers (`server.js`, `config/database.js`), the latter calling `process.exit(0)` immediately; no shutdown timeout; `uncaughtException` exits without closing the server.
- CORS allow-list, Vercel-preview regex, and `app.set('trust proxy', 1)` are hardcoded.
- Auth cookies hardcode `sameSite: isProduction ? 'none' : 'lax'` in 5 places in `authController.js`.
- Health response reports `process.env.npm_package_version`, which is undefined when started with `node` directly (as a container will) — it always shows the `1.0.0` fallback.
- Frontend reads build-time env only (A2).
- `npm run seed` points at a missing file; `engines.node` is `>=16`.

## Goals

- One port (5000) everywhere.
- Liveness vs readiness endpoints reflecting real state, without changing `/health` for existing consumers.
- One graceful-shutdown routine with a hard timeout below Docker's stop grace period.
- CORS origins, cookie `SameSite`/`Secure`, and proxy-hop count driven by env.
- SPA reads runtime config from `window.__APP_CONFIG__` (served as `/env.js`), falling back to build-time env, then to the relative path `/api/v1`.

## Steps

1. **Port**: change `server.js` default `PORT` to `5000`; update `.env.example`. Render sets `PORT` itself, so production is unaffected.
2. **Health endpoints** (outside `/api/`, so the rate limiter never applies and no auth is needed):
   - `GET /health/live` → 200 if the process responds (no dependency checks).
   - `GET /health/ready` → 200 only when `mongoose.connection.readyState === 1` and the server isn't shutting down; else 503 with `{ status, checks: { mongo } }`.
   - Leave `GET /health` exactly as is until cutover (phase 7), so Render's health check doesn't start restarting the service on a Mongo blip.
   - Report version from `APP_VERSION` (set by the image build in phase 4), falling back to `package.json`'s version read at startup.
3. **Graceful shutdown**: new `src/utils/shutdown.js` exporting `registerShutdown({ server, io })`:
   - Handles `SIGTERM`/`SIGINT` once (idempotent flag); flips readiness to failing immediately.
   - Then `io.close()`, `server.close()`, `mongoose.connection.close()`, exit 0.
   - Forces exit 1 after `SHUTDOWN_TIMEOUT_MS` (default 10000) if anything hangs.
   - Remove the `SIGINT` handler from `config/database.js`; route `unhandledRejection` / `uncaughtException` through the same routine with exit code 1.
4. **Proxy & CORS**:
   - `app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1))` — 1 on Render, 2 behind Caddy → nginx (phase 7).
   - Replace the hardcoded origin list with `CORS_ORIGINS` (comma-separated) and optional `CORS_ORIGIN_REGEX`; defaults equal today's values so Vercel/Render keep working. Socket.IO uses the same `isAllowedOrigin`.
5. **Cookies**: one `cookieOptions()` helper reading `COOKIE_SAMESITE` (`lax|strict|none`) and `COOKIE_SECURE`. Defaults preserve today's behaviour (`none`+secure in production) until the cutover flips them to `lax` (phase 7). Replace the 5 inline objects.
6. **Frontend runtime config**:
   - New `src/lib/runtimeConfig.ts`: `getConfig(key)` → `window.__APP_CONFIG__?.[key] ?? import.meta.env[\`VITE_${key}\`] ?? default`. Defaults: `API_BASE_URL = '/api/v1'`, `STRIPE_PUBLISHABLE_KEY = ''`.
   - Use it in `src/lib/api.ts`, `src/contexts/AuthContext.tsx`, `src/pages/Payment.tsx`, `src/pages/Subscription.tsx`, `src/components/dashboard/MyListings.tsx`.
   - `index.html`: `<script src="/env.js"></script>` before the module script. Commit `public/env.js` containing `window.__APP_CONFIG__ = {};` so `npm run dev` and Vercel behave as today (Vercel keeps `VITE_API_BASE_URL` set, so the relative default never applies there).
   - `vite.config.ts`: dev-server proxy `'/api'` → `process.env.VITE_DEV_PROXY_TARGET ?? 'http://localhost:5000'` so the relative URL works in non-Docker dev and (with `http://api:5000`) inside compose.
7. **Seed**: check whether `scripts/createTestUsers.js` covers seeding; if yes, point `npm run seed` at it, otherwise write `src/scripts/seedDatabase.js` (categories + admin from env). No broken npm scripts.
8. **Node version**: `engines.node: ">=22 <23"`, root `.nvmrc` = `22`.

## Files Affected

- `urdu-rent-space-backend/src/server.js`, `src/config/database.js`, `src/controllers/authController.js`, `package.json`, `.env.example`
- New: `urdu-rent-space-backend/src/utils/shutdown.js` (and possibly `src/scripts/seedDatabase.js`)
- `urdu-rent-space/index.html`, `vite.config.ts`, `src/lib/api.ts`, `src/contexts/AuthContext.tsx`, `src/pages/Payment.tsx`, `src/pages/Subscription.tsx`, `src/components/dashboard/MyListings.tsx`
- New: `urdu-rent-space/src/lib/runtimeConfig.ts`, `urdu-rent-space/public/env.js`, `/.nvmrc`

## Acceptance Criteria

- `/health/ready` → 503 with Mongo stopped, 200 with it up; `/health/live` → 200 in both; `/health` response unchanged.
- `kill -TERM <pid>` logs a clean shutdown and exits 0 within the timeout; a deliberately hung handler forces exit after `SHUTDOWN_TIMEOUT_MS`.
- Editing `public/env.js` to set `API_BASE_URL` changes the API the SPA calls without rebuilding.
- `npm run dev` for both apps still works (frontend now proxies `/api`), and a Vercel preview + Render deploy of this branch behaves exactly as production does today.
