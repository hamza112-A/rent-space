# Phase 4: Backend Image

## Context

The API image is the core artifact: it runs in local dev, the CI smoke test, and production. It must be small, reproducible, secure by default, and behave correctly under an orchestrator (signals, health, logs). Depends on phases 1–3 (port 5000, health endpoints, graceful shutdown, config validation, remediated dependencies).

## Current State

- No Dockerfile. Runtime deps include native `sharp` (libvips) — A5.
- No build step; entrypoint is `node src/server.js` (after phase 3: `server.js` + `app.js`).
- Maintenance scripts in `scripts/` and `src/scripts/` must be runnable from the same image (A15).

## Goals

- Multi-stage Dockerfile with targets `deps` (prod `node_modules`), `dev` (all deps, nodemon), `runtime` (final).
- Built and tested for **`linux/arm64`** (production host is Oracle Ampere A1, A18); `node:22-alpine` publishes official arm64 variants, so no change to the base image name.
- Final image: `node:22-alpine`, non-root `node` user (uid 1000), contains only `src/`, `scripts/`, `package*.json`, prod `node_modules`.
- Correct PID 1 behaviour (signals forwarded, zombies reaped) and a built-in `HEALTHCHECK`.
- Works with a read-only root filesystem.
- Reproducible: `npm ci` from lockfile, pinned base, BuildKit cache mounts.
- Size budget set from the first real build (expect roughly 250–350 MB — `sharp`/libvips and `twilio` dominate), then enforced in CI.

## Steps

1. **`.dockerignore`** (`urdu-rent-space-backend/`): `node_modules`, `.env*` except `.env.example`, `ci.env`, `logs`, `test-*.js`, `tests/`, `coverage`, `*.md`, `.git`, editor files.
2. **Dockerfile**, `# syntax=docker/dockerfile:1.7`:
   - `ARG NODE_VERSION=22` → `FROM node:${NODE_VERSION}-alpine AS base`; `WORKDIR /app`.
   - `deps`: copy `package*.json`; `RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev`.
   - `dev`: from `base`; `ENV NODE_ENV=development`; `npm ci` (all deps); `CMD ["npx","nodemon","src/server.js"]` — source is synced in by Compose Watch (phase 6).
   - `runtime`: from `base`; `ENV NODE_ENV=production`; `RUN apk add --no-cache tini`; `COPY --from=deps --chown=node:node /app/node_modules ./node_modules`; copy `package*.json`, `src/`, `scripts/` with `--chown=node:node`; `USER node`; `EXPOSE 5000`; `ENTRYPOINT ["/sbin/tini","--"]`; `CMD ["node","src/server.js"]`.
   - `HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 CMD wget -qO- http://127.0.0.1:5000/health/live || exit 1` (busybox `wget`; liveness, not readiness, so a Mongo blip doesn't mark the container unhealthy — compose uses readiness for startup ordering).
   - Build args `APP_VERSION`, `GIT_SHA`, `BUILD_DATE` → `ENV APP_VERSION` and OCI labels (`org.opencontainers.image.{title,source,revision,created,version}`).
3. Verify `sharp` on musl **and on arm64** (production runs on Oracle Ampere A1, A18): `docker run --platform linux/arm64 --rm <img> node -e "require('sharp')"`. `sharp` ships prebuilt `linuxmusl-arm64` binaries from 0.33+, so this should work without a source build; if it fails, switch the base to `node:22-bookworm-slim` (decision table in the overview) rather than debugging a musl/arm64 cross-compile.
4. Run with `--read-only --tmpfs /tmp` and exercise an image upload end to end (multer memory → sharp → Cloudinary) to confirm nothing writes to disk.
5. **Memory**: uploads are buffered in memory (A14: up to ~100 MB per listing request). Load-test 3 concurrent max-size listing uploads and record peak RSS; that number sets the container memory limit in phase 7.
6. Hadolint clean; record the image size and set the CI budget (phase 8) ~10% above it.

## Files Affected

- New: `urdu-rent-space-backend/Dockerfile`, `urdu-rent-space-backend/.dockerignore`

## Acceptance Criteria

- `docker build --target runtime -t rent-space-api ./urdu-rent-space-backend` succeeds from a clean cache; a source-only change rebuild reuses the `deps` layer.
- `docker run --read-only --tmpfs /tmp --env-file ci.env rent-space-api` becomes `healthy`; `whoami` → `node`; `nodemon`, `jest`, `eslint` absent from the image.
- `docker run --rm rent-space-api node scripts/expireListings.js` runs (and fails cleanly without a DB) — proving scripts ship in the image.
- `docker stop` finishes well under 10 s with a clean shutdown log (no SIGKILL, exit 0).
- Peak memory under concurrent max-size uploads is measured and recorded; image size recorded as the CI budget baseline.
- Hadolint: no errors.
