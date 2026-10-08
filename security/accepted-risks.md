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

Re-run `npm audit --omit=dev --audit-level=high` after the phase 3 dependency
work and update this section with whatever remains (expected: mostly
build-time tooling like `vite`/`esbuild`/`postcss`, which doesn't ship in the
served `dist/` bundle — Trivy can't see it either since no package metadata
ships in the nginx image, which is why phase 8's CI gates frontend deps on
`npm audit` rather than an image scan).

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
