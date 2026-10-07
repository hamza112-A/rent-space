# Phase 2: Configuration & Secrets

## Context

Containerized apps fail in confusing ways when config is wrong: a missing `JWT_SECRET` becomes a runtime 500, not a startup error. The backend reads ~28 env vars with no validation, `.env.example` and the real `.env` have drifted (the example uses `JWT_EXPIRES_IN`, the real file `JWT_EXPIRE`; the code reads both), and `.env.example` lists ~20 variables nothing reads. This phase defines one config contract, validates it at boot, and sets the secrets rules. It comes before the images and compose files because every one of them is built on this contract (env files, CI dummy config, required-vs-optional).

## Current State

- Backend `process.env` reads: `ADMIN_FRONTEND_URL, API_VERSION, BCRYPT_ROUNDS, CLOUDINARY_*, EMAIL_FROM, FRONTEND_URL, JWT_EXPIRE, JWT_EXPIRES_IN, JWT_REFRESH_EXPIRE, JWT_REFRESH_EXPIRES_IN, JWT_REFRESH_SECRET, JWT_SECRET, MAX_FILES_PER_LISTING, MAX_FILE_SIZE, MONGODB_URI, NODE_ENV, PORT, RATE_LIMIT_*, SENDGRID_API_KEY, STRIPE_CONNECT_COUNTRY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, TWILIO_*` — plus the new phase 1 vars (`CORS_ORIGINS`, `CORS_ORIGIN_REGEX`, `COOKIE_SAMESITE`, `COOKIE_SECURE`, `TRUST_PROXY_HOPS`, `SHUTDOWN_TIMEOUT_MS`, `APP_VERSION`).
- `.env.example` also lists unused vars (JazzCash, Easypaisa, Redis, Google Maps, session, logging, plan prices, feature flags).
- `stripe` is initialised at module load in `server.js` (`require('stripe')(process.env.STRIPE_SECRET_KEY)`), so config must be loaded before any route module.
- Frontend: two public values only (A2).

## Goals

- A single config module in the backend, validated at boot; the process exits 1 with a message listing **every** missing/invalid variable.
- `.env.example` files that exactly match what the code reads, grouped and commented (required/optional, secret/public, default).
- One name per setting (`JWT_EXPIRES_IN` canonical; `JWT_EXPIRE` accepted as a deprecated alias for one release — same for the refresh pair).
- Written secrets policy for dev, CI, and production.

## Steps

1. **`src/config/env.js`**: validate `process.env` with `joi` (already a dependency) into a frozen `config` object, loaded first thing in `server.js` and in every script under `scripts/`.
   - Required when `NODE_ENV=production`: `MONGODB_URI`, `JWT_SECRET` (≥32 chars), `JWT_REFRESH_SECRET` (≥32 chars, ≠ `JWT_SECRET`), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `CLOUDINARY_*`, `SENDGRID_API_KEY`, `EMAIL_FROM`, `FRONTEND_URL`.
   - Optional with defaults: everything else. Twilio optional (SMS degrades gracefully when absent).
   - Support `<NAME>_FILE` for every secret (read the value from the file path) so Docker secrets work without code changes later.
2. Replace direct `process.env.X` reads with `config.x` — `server.js`, auth, payments, uploads first, then the rest.
3. Rewrite `urdu-rent-space-backend/.env.example` to match exactly; list removed unused entries in the commit message so nothing is lost.
4. Add `urdu-rent-space/.env.example` (the two public values, noting that in Docker they're set at runtime via `APP_*`) and plan the root `.env.example` (compose-level vars, created in phase 6).
5. Define a **CI config profile**: a committed `ci.env` with obviously fake, correctly-shaped values (`sk_test_dummy`, 32-char dummy JWT secrets, `SG.dummy`) so the phase 8 smoke test can boot the API in production mode.
6. **Secrets policy** (write it into this doc as a "Policy" section when implemented):
   - Dev: `.env` files, git-ignored; local Mongo credentials are throwaway.
   - CI: GitHub Actions secrets scoped to environments; never passed as build args.
   - Prod: `/etc/rent-space/api.env` owned by the deploy user, mode `600` (the compose CLI reads it as the invoking user); optionally upgrade to Docker secrets via the `_FILE` support, or SOPS-encrypted files in git.
   - Rotation procedures for JWT secrets (invalidates sessions), Stripe keys, SendGrid/Cloudinary keys, Mongo passwords.
7. Run gitleaks over the full history once now; add it to CI in phase 8.

## Files Affected

- New: `urdu-rent-space-backend/src/config/env.js`, `urdu-rent-space-backend/ci.env`, `urdu-rent-space/.env.example`
- `urdu-rent-space-backend/.env.example`, `src/server.js`, `scripts/*.js`, other files reading `process.env` (incremental)

## Policy

- **Dev**: `.env` files, git-ignored (`urdu-rent-space-backend/.gitignore`, `urdu-rent-space/.gitignore`); local MongoDB credentials are throwaway and never shared with production.
- **CI**: `urdu-rent-space-backend/ci.env` holds obviously-fake, correctly-shaped values and is committed — it boots the API in `NODE_ENV=production` for the phase 8 smoke test without touching real secrets. Real CI secrets (e.g. a GHCR push token) live in GitHub Actions environment secrets, scoped per environment, never passed as build args (phase 8).
- **Prod**: `/etc/rent-space/{prod,staging}/api.env` owned by the `deploy` user, mode `600` (phase 7). `src/config/env.js` also accepts a `<NAME>_FILE=/path/to/secret` sibling for any secret, so this can be upgraded to Docker/Compose secrets or SOPS-encrypted files in git later without a code change.
- **Rotation**: rotating `JWT_SECRET`/`JWT_REFRESH_SECRET` invalidates every existing session (all refresh tokens stop verifying) — rotate during a maintenance window and expect a mass re-login. Stripe/SendGrid/Cloudinary keys can be rotated independently (generate the new key, update the env file, restart the API, revoke the old key once confirmed). MongoDB Atlas passwords: create a new DB user, update `MONGODB_URI` everywhere it's deployed, confirm connectivity, then delete the old user — never rotate by editing the existing user's password in place while the old `MONGODB_URI` might still be cached somewhere.

## gitleaks Findings (2026-10-07)

Ran `gitleaks detect --source . --log-opts="--all"` over the full history once, per step 7. Three findings:

- `TROUBLESHOOTING_DISPUTES.md` (`YOUR_JWT_TOKEN`) and `FORGOT_PASSWORD_SETUP.md` (`abc123def456...`) — placeholder text, not real secrets. No action needed.
- `MONGODB_CONNECTION_FIX.md` — a **real** MongoDB Atlas username/password/connection string, committed in cleartext since 2026-08-14. The same credential was also found (gitleaks didn't flag these, found by a follow-up manual grep) in `SETUP_SUMMARY.md` (plus a second, different `admin` password) and `urdu-rent-space-backend/PASSWORD_RESET_GUIDE.md`.
  - **Resolution**: all four files were redacted to placeholders in the phase 2 commit. Per the repo owner's explicit decision, the credential was **not rotated** and git history was **not rewritten** — the real password therefore still exists in past commits (`0b0cf4156`, and the commits that introduced it in the other two files) until someone rotates the Atlas password and/or rewrites history. Tracked as an open item, not a false positive.

## Acceptance Criteria

- Starting the API with `NODE_ENV=production` and `MONGODB_URI` + `JWT_SECRET` unset fails immediately, naming both, exit code 1.
- Every variable in each `.env.example` is read by the code, and every variable the code reads appears in an `.env.example` (verified by a small grep script kept in `scripts/`).
- `JWT_EXPIRE` in the existing Render env still works (alias) and logs a deprecation warning.
- gitleaks reports no secrets in git history (or findings are rotated and documented) — see "gitleaks Findings" above; the one real credential is documented, not yet rotated.
