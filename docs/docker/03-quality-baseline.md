# Phase 3: Quality & Dependency Baseline

## Context

The CI pipeline (phase 8) is meant to block merges on lint, typecheck, tests, and vulnerability scans — but today **every one of those checks already fails** (findings A12, A13). Turning them on as-is would block all work; turning them on as "non-blocking" would make them noise forever. This phase gets each check to green once, so the gates can be blocking from the day they're added, and it removes dependency weight before images are built.

## Current State

- Frontend `npx eslint .` → 136 problems (113 errors, 23 warnings), mostly `@typescript-eslint/no-explicit-any`.
- Frontend `tsc --noEmit -p tsconfig.app.json` → 2 errors (`src/components/dashboard/DashboardShell.tsx` imports `LucideIcon` from `react`; `src/hooks/useFilterState.ts` unsafe cast). `vite build` still succeeds.
- Backend `npm run lint` (`eslint src/`) exits 2 — no ESLint config file exists.
- Backend `npm test` (`jest`) exits 1 — no test files.
- `npm audit --omit=dev`: backend 1 critical (`proxy-addr`) + 12 high + 10 moderate; frontend 19 high + 3 moderate.
- Unused backend deps: `express-session`, `connect-mongo`, `node-cron`, and the `crypto` npm shim (Node has a built-in `crypto`).
- Frontend has both `package-lock.json` and `bun.lockb` (A16).

## Goals

- `lint`, `typecheck`, `test`, and `build` all pass in both apps from a clean `npm ci`.
- No critical/high vulnerabilities with an available fix in **runtime** dependencies; anything accepted is listed with a reason and an expiry date.
- Unused dependencies and the second lockfile removed.

## Steps

1. **Backend lint**: add an ESLint config (flat `eslint.config.js` if moving to ESLint 9, or `.eslintrc.cjs` for the installed v8) with `eslint:recommended` + Node globals; fix errors; leave stylistic rules out.
2. **Backend tests**: change the script to `jest --passWithNoTests`, and add one real smoke test with `supertest` (already a devDependency) for `/health/live`. This needs `server.js` split into `app.js` (builds the Express app) and `server.js` (connects DB, listens) — a small refactor that also makes future tests possible.
3. **Frontend typecheck**: fix the 2 TS errors (`LucideIcon` comes from `lucide-react`; correct the generic cast in `useFilterState`).
4. **Frontend lint**: fix real errors; for `no-explicit-any` (the bulk), either type them properly or downgrade that one rule to `warn` with a tracked follow-up — decide based on count after the other fixes. The CI gate is "zero errors", warnings allowed.
5. **Dependency remediation**, backend then frontend, one commit per group so regressions are bisectable:
   - `npm audit fix` (semver-compatible) → re-run app smoke checks.
   - Targeted upgrades for what remains: `express` 4.21.x (pulls fixed `proxy-addr`, `path-to-regexp`), `mongoose` 8.x latest, `socket.io` 4.8.x (`engine.io`, `ws`, `socket.io-parser`), `sharp` 0.34.x, `axios`, `joi` 17.13.x; `cloudinary` v1 → v2 is a breaking API change — upgrade in its own commit and retest uploads.
   - Frontend: `react-router-dom` 6.30.x (ships in the bundle — highest priority); build tooling (`tailwindcss`, `postcss`, `glob`, `micromatch` chain) via `npm audit fix` / minor bumps.
   - Retest the critical flows (auth, listing create with images, Stripe test payment, messages) after each group.
6. **Remove unused deps**: `express-session`, `connect-mongo`, `node-cron`, `crypto` (verify no imports first). Keep `morgan` until phase 9 replaces logging.
7. **Lockfile**: delete `urdu-rent-space/bun.lockb`; confirm the next Vercel deploy installs with npm and succeeds.
8. **Exceptions file**: `security/accepted-risks.md` (or `.trivyignore` with comments) listing any vulnerability that can't be fixed yet, with justification and a review date.

## Files Affected

- New: backend ESLint config, `urdu-rent-space-backend/src/app.js`, a first test file under `urdu-rent-space-backend/tests/`, `security/accepted-risks.md`
- `urdu-rent-space-backend/package.json`, `package-lock.json`, `src/server.js`
- `urdu-rent-space/package.json`, `package-lock.json`, `eslint.config.js` (if a rule is downgraded), `src/components/dashboard/DashboardShell.tsx`, `src/hooks/useFilterState.ts`, files touched by lint fixes
- Removed: `urdu-rent-space/bun.lockb`

## Acceptance Criteria

- From a clean clone: `npm ci && npm run lint && npm test` (backend) and `npm ci && npm run lint && npx tsc --noEmit -p tsconfig.app.json && npm run build` (frontend) all exit 0.
- `npm audit --omit=dev --audit-level=high` exits 0 in both apps, or every remaining finding is in the accepted-risks list.
- Auth, listing creation with images, a Stripe test payment, and messaging still work on a Vercel/Render preview after the upgrades.
