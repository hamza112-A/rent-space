# Accepted Security Risks

Vulnerabilities that can't be fixed right now, with justification and a
review date. Anything not listed here is expected to be clean —
`npm audit --omit=dev --audit-level=high` must exit 0 in both apps (phase 3
acceptance criteria) and this file is where an exception gets recorded
instead of silently ignored.

## Backend (`urdu-rent-space-backend`)

| Package chain | Severity | Why accepted | Review by |
|---|---|---|---|
| `braces` → `chokidar`/`micromatch` → `nodemon`/`jest-message-util` (dev only) | high | `npm audit fix --force`'s only resolution path is `nodemon@1.x` or older `expect`/`jest` — both are downgrades past what we run today (`nodemon@3.1.14`, `jest@30`). Dev-only: `npm ci --omit=dev` (used by the production image, phase 4) never installs these. | 2026-01-15 |
| `sprintf-js` → `argparse` → `js-yaml` → `@istanbuljs/load-nyc-config` → `babel-plugin-istanbul` (dev only, jest coverage) | moderate | Same situation: the suggested fix is `jest@25`, a downgrade. Dev-only, not in the production image. | 2026-01-15 |

Production dependencies (`npm audit --omit=dev`): **0 vulnerabilities** as of
2026-10-08, after removing unused packages (`express-session`,
`connect-mongo`, `node-cron`, the `crypto` shim, unused `uuid`) and upgrading
`express`, `mongoose`, `socket.io`, `axios`, `joi` (via `npm audit fix`) and
`sharp`, `cloudinary` (major version bumps, each verified against the actual
API surface `uploadService.js` uses — see phase 3 commits).

## Frontend (`urdu-rent-space`)

After `npm audit fix` (brought 22 production findings down to 3):

| Package chain | Severity | Why accepted | Review by |
|---|---|---|---|
| `braces` → `chokidar`/`micromatch`/`fast-glob` → `tailwindcss@3.x` → `tailwindcss-animate` | high | No fix available at all (not even a breaking one) while pinned to Tailwind v3. Build-time only — `chokidar`/`fast-glob` never ship in `dist/`, and Trivy can't see JS bundled into the nginx image anyway (no package metadata ships), which is why phase 8 gates this via `npm audit` instead. | 2026-01-15 (re-check when a Tailwind v4 migration is considered) |
| `postcss-selector-parser` → `postcss-nested` (pulled in by `tailwindcss@3.x`) | moderate | Same as above: no fix while on Tailwind v3, build-time only. | 2026-01-15 |
| `react-router` / `react-router-dom` (6.30.6, latest 6.x) | moderate | Two findings — an open-redirect via a backslash-prefixed path in `<Link>`/`useNavigate`, and an SSR-hydration constructor-injection issue that doesn't apply here (this is a client-only SPA, never server-rendered) — are fixed only in react-router v7, a major version with real routing-API changes across every page. This app never feeds a user-controlled value (query param, form field) into `<Link>`/`useNavigate` as a redirect target, so the open-redirect's practical exposure is low here. Upgrading needs a full browser regression pass across every route, which wasn't possible in this session (no browser automation tool available) — a real follow-up, not a dismissal. | 2026-01-15 |

## Known leaked credential (not a dependency, tracked here for visibility)

A real MongoDB Atlas username/password was committed in plaintext across
three docs (`MONGODB_CONNECTION_FIX.md`, `SETUP_SUMMARY.md`,
`urdu-rent-space-backend/PASSWORD_RESET_GUIDE.md`), found by the phase 2
gitleaks run. The working-tree copies were redacted, but the repo owner
chose not to rotate the credential or rewrite git history — see
`docs/docker/02-config-and-secrets.md` → "gitleaks Findings". This should be
revisited before the phase 7 production cutover.

## Process

- Re-run both audits whenever Dependabot (phase 8) opens a PR touching a
  listed package, and whenever this file's review date passes.
- Remove a row once the real fix becomes available without a downgrade.
