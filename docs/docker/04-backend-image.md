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
   - `dev`: from `base`; `ENV NODE_ENV=development`; `npm ci` (all deps); `COPY src/ scripts/` for a working initial baseline (Compose Watch's `sync` only syncs on *changes*, not an initial sync — see phase 6 Results); `CMD ["npx","nodemon","src/server.js"]`.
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

## Results (2026-10-13, verified with Docker locally)

- **Image size — corrected 2026-10-13**: **87.1 MB** on `linux/amd64`, 87.9 MB on `linux/arm64` — well under the 250–350 MB estimate. The original 392/389 MB figures above were measured via `docker images`, whose Size column turned out to badly over-count shared/cached layers (a Docker Desktop/containerd-snapshotter quirk, caught while debugging the frontend image's size the same way). `docker inspect --format '{{.Size}}'` and `docker save | wc -c` agree with each other and are what phase 8's CI budget should check. **CI budget (phase 8): 100 MB**, ~10% above the measured baseline.
- **Image size — re-baselined 2026-12-23 (Mongo → Postgres migration)**: the 87 MB baseline above predates the Prisma migration and no longer applies. CI measured **432 MB** after the migration (`npm ci --omit=dev` was pulling in the full `prisma` CLI — the postinstall step's only real user — plus its transitive `@prisma/config` tree, purely to run `prisma generate`). Moved `prisma` to `devDependencies` (it's already an optional peer of `@prisma/client`, which is all the runtime code actually needs) and gave the Dockerfile a dedicated `generate` stage: full deps there run `prisma generate` once, and only its `node_modules/.prisma` output is copied into the `deps`-only (`--omit=dev --omit=optional`) runtime image — the CLI, `@prisma/engines`' extra platform binaries, and their vulnerable transitive deps (`effect`, `mysql2`, `deepmerge-ts`) never ship. That alone brought it to **295 MB** (`docker inspect --format '{{.Size}}'`, measured in CI). The remaining footprint is Prisma's own bundled query engine binary plus `sharp`/`twilio`/`stripe`/`cloudinary`/`socket.io` — all genuinely used at runtime; shrinking further would mean switching Prisma to driver-adapter mode (`@prisma/adapter-pg`, a preview feature, no native engine binary) or dropping one of those SDKs, neither of which is a CI-hygiene fix. **CI budget (phase 8), revised: 325 MB**, ~10% above the new measured baseline — not the original 100 MB, which assumed the pre-Prisma dependency set.
- **Image size — corrected again 2026-12-23 (`sharp` runtime crash)**: the 295 MB figure above came from a `deps` stage built with `npm ci --omit=dev --omit=optional`, which silently also stripped `sharp`'s required platform binary (`@img/sharp-linuxmusl-arm64` / `@img/sharp-libvips-linuxmusl-arm64`), crashing every `api` container on boot (`Could not load the "sharp" module`). This had gone uncaught because the CI Smoke test — the only check that actually starts the container — had itself been silently skipped for an unknown period (see the phase 8 runbook notes on the size-check's `exit 1` masking later steps). First attempt: drop `--omit=optional` entirely — but `prisma` turns out to be recorded as `devOptional` in the lockfile (reachable from both a dev edge *and* an optional peer edge of `@prisma/client`), so excluding it needs **both** `--omit=dev` and `--omit=optional` together; dropping just one brought its whole CLI tree back (`@prisma/engines`, `effect`, `mysql2`, `deepmerge-ts`) and ballooned the image to 458 MB. Final fix: keep `--omit=dev --omit=optional` in the `deps` stage, and instead copy only `sharp`'s two musl/arm64 packages explicitly from the `generate` stage (which has no omits) — the same targeted-copy pattern already used for `node_modules/.prisma`. CI measured **314 MB**. **CI budget (phase 8), revised again: 345 MB.**
- **arm64 verified**: built via `docker buildx build --platform linux/arm64` (QEMU-emulated locally, since this dev machine is `x86_64`; the real Oracle Ampere A1 host runs it natively). `require('sharp')` succeeds on both architectures with the stock `node:22-alpine` base — no need for the `bookworm-slim` fallback.
- **Hadolint**: clean except one `info`-level `DL3066` ("non-numeric user-id") for `USER node`, which is intentional (matches the plan's `node` user, not a numeric uid) and not an error.
- **`docker stop` timing — a real bug found and fixed**: the first test measured **9.77 s**, not "well under 10 s" as required. Root cause: `mongoose.connection.close()` does not abandon an in-flight connection attempt — if `SIGTERM` arrives while the driver is mid-`connecting` (e.g. retrying a DNS failure for an unreachable Mongo host), `close()` waits for that attempt to settle first, bounded by `serverSelectionTimeoutMS` (10 s in `config/database.js`), not by anything `shutdown.js` controls. Fixed in `src/utils/shutdown.js` by racing `mongoose.connection.close()` against a 3 s timeout instead of awaiting it unconditionally. Re-verified twice after the fix: **3.19 s** and **3.27 s**, `ExitCode=0`, no `SIGKILL`.
- **Memory**: a synthetic test (3 concurrent requests × 10 files × a realistic ~9.4 MB JPEG each, run through the same `sharp` resize+encode pipeline `uploadService.js` uses, inside the built container) measured **peak RSS 349 MB**. That's the sharp-processing sub-case in isolation — it doesn't include multer's retained raw buffers held until the response completes, or the rest of the app's resident footprint (Express, Mongoose, Socket.IO). Combined with the plan's own generous headroom reasoning (6 GB on the Oracle A1.Flex host), **recommend a 1.5 GB container memory limit for `api` in phase 7**, consistent with the plan's original estimate.
- Maintenance script (`scripts/expireListings.js`) runs from the image and fails cleanly (exit 1) when Mongo is unreachable, confirming scripts ship correctly (A15).
