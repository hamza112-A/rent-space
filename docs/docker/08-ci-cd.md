# Phase 8: CI/CD

## Context

Images should be built once by CI, scanned, and promoted — never built by hand on a laptop or on the production server. This phase adds GitHub Actions pipelines for pull requests (verify) and `main` / tags (publish → staging → gated production). Depends on phases 3–7; because phase 3 made every check green, all gates here are **blocking** from day one.

## Current State

- Only workflow: `keep-alive.yml` (Render warm-up; removed at cutover).
- After phase 3: lint, typecheck, tests, build, and `npm audit --audit-level=high` pass in both apps.

## Goals

- **PR pipeline** (`ci.yml`): lint, typecheck, test, build, Hadolint, image build (no push), compose smoke test, image-size budget, Trivy, gitleaks, `npm audit`.
- **Release pipeline** (`release.yml`): build + push to GHCR with SBOM and provenance → auto-deploy **staging** → manual-approval deploy to **production** with automatic rollback.
- Path filters, concurrency groups, least-privilege tokens, pinned actions, Dependabot.

## Steps

1. **`.github/workflows/ci.yml`** (on `pull_request`, and push to non-`main` branches):
   - `backend`: `actions/setup-node` (`node-version-file: .nvmrc`, npm cache) → `npm ci` → `npm run lint` → `npm test`.
   - `frontend`: `npm ci` → `npm run lint` → `npx tsc --noEmit -p tsconfig.app.json` → `npm run build`.
   - `audit`: `npm audit --omit=dev --audit-level=high` in both apps (this is the gate for frontend deps — Trivy can't see JS libraries bundled into `dist/` because no package metadata ships in the nginx image).
   - `docker` job runs on **`ubuntu-24.04-arm`** (free native arm64 runner for public repos, confirmed — production is Oracle Ampere A1, A18; this also means the PR build and the smoke test run on the same architecture that will actually ship, which amd64 CI would not have caught, e.g. a native-module issue): Hadolint both Dockerfiles → `docker/setup-buildx-action` → `docker/build-push-action` (`push: false`, `load: true`, `cache-from/to: type=gha`, `platforms: linux/arm64`) for `api` and `web` → fail if either image exceeds its size budget (phase 4/5 baselines) → **smoke test**: `docker compose -f compose.yaml -f compose.ci.yaml up -d --wait`, then `curl` through `web`: `/healthz`, `/`, `/env.js`, `/api/v1/categories`, a deep link, and `/health/ready` on the API → `docker compose down -v`.
   - `security`: Trivy image scan of both images (fail on CRITICAL/HIGH with a fix available, honouring the phase 3 accepted-risks file) + Trivy config scan of Dockerfiles/compose; gitleaks on the PR diff.
   - `paths` filters: docs-only changes (`**/*.md`, `docs/**`) skip everything except gitleaks; `concurrency: ci-${{ github.ref }}` with `cancel-in-progress: true`.
2. **`compose.ci.yaml`**: adds `build:` (target `runtime`) for both services, a throwaway `mongo`, `env_file: urdu-rent-space-backend/ci.env` (phase 2 dummy config, `NODE_ENV=production`), and publishes only `web` on a local port.
3. **`.github/workflows/release.yml`** (push to `main`, tags `v*.*.*`), running on **`ubuntu-24.04-arm`**:
   - `docker/metadata-action` tags: `sha-<short>` always; `main`; semver `1.2.3` + `1.2` and `latest` on tags only.
   - `build-push-action`: `platforms: linux/arm64` only (production is Oracle Ampere A1; no amd64 build to maintain, no QEMU, no manifest merging); `provenance: mode=max`, `sbom: true`; build args `APP_VERSION`, `GIT_SHA`, `BUILD_DATE`. If the host ever moves to an amd64 provider, add `linux/amd64` back here using a regular `ubuntu-latest` runner alongside this one.
   - Trivy scan of the pushed digest → upload SARIF to GitHub code scanning.
   - `deploy-staging` (environment `staging`, automatic): SSH as `deploy` → set `TAG=sha-<short>` → `docker compose pull` → `docker rollout ... api` → `up -d web edge` → poll `https://rentspace-staging.duckdns.org/health/ready` → on failure redeploy `last-good-tag` and fail the job.
   - `deploy-production` (environment `production`, **required reviewer**): same steps against the prod project; record `last-good-tag` only after the health check passes. Database migrations (phase 9) run as a step before the rollout when the release notes call for them.
4. **Permissions & supply chain**: workflow-level `permissions: contents: read`; `packages: write`, `id-token: write`, `attestations: write`, `security-events: write` only on jobs that need them; pin third-party actions to commit SHAs; SSH host key pinned in a secret (no `StrictHostKeyChecking=no`); deploy key restricted to the `deploy` user.
5. **`.github/dependabot.yml`**: weekly updates for `npm` (both apps), `docker` (both Dockerfiles + compose base images), `github-actions`; group minor/patch updates.
6. **Branch protection** on `main`: require `ci` jobs, require up-to-date branches, block force pushes.

## Files Affected

- New: `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/dependabot.yml`, `compose.ci.yaml`
- Later: remove `.github/workflows/keep-alive.yml` (after cutover)

## Results (2026-10-13)

- `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/dependabot.yml`, and `compose.ci.yaml` are written, matching every bullet in the Steps section above. All third-party actions are pinned to real commit SHAs resolved directly from each action's repo via `git ls-remote` (not guessed), with the version in a trailing comment.
- `compose.ci.yaml` was run for real, locally, exactly as `ci.yml`'s smoke-test step does: `docker compose -f compose.yaml -f compose.ci.yaml up -d --build --wait` brought all three services (`api`, `web`, `mongo`) to `healthy`, and every one of the documented curl checks passed — `/healthz` (200 `ok`), `/` (200), `/env.js` (served from tmpfs), `/api/v1/categories` (200, proxied through to a live Mongo), a deep link (200), and `/health/ready` on the API directly (200, `mongo: OK`).
- Both workflow files validated with `actionlint` (installed via Homebrew for this): zero errors. The only `shellcheck` findings are two `info`-level SC2029 notes on the intentional client-side variable expansion in the SSH rollback commands — not a bug, that's the point (the already-known tag/host gets embedded into the command sent to the server, not re-interpreted remotely).
- **Not done, and can't be from here**: the actual GHCR push (needs `release.yml` to run in GitHub Actions against the real repo), the `staging`/`production` GitHub Environments with their secrets (`DEPLOY_SSH_KEY`, `STAGING_HOST`, `PRODUCTION_HOST`, `STAGING_KNOWN_HOSTS`, `PRODUCTION_KNOWN_HOSTS`) and the production environment's required-reviewer rule, and branch protection on `main` — all configured in GitHub's own Settings UI (or via `gh api`), not expressible as files in this repo. None of it can go live until phase 7's server actually exists.

## Acceptance Criteria

- A docs-only PR runs only gitleaks; a backend PR runs the full pipeline in < 10 minutes with a warm cache.
- A deliberately broken Dockerfile, a failing healthcheck, an oversized image, a high-severity vulnerable dependency, or a committed fake secret each fail the PR.
- Merging to `main` publishes `ghcr.io/hamza112-a/rent-space-{api,web}:sha-<short>` with SBOM + provenance (`docker buildx imagetools inspect` shows both) and deploys staging automatically.
- Approving `production` deploys with zero failed requests; a simulated failing readiness check triggers automatic rollback to the previous tag.
