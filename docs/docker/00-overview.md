# Dockerization Plan — Overview

## Context

Master index for containerizing Urdu Rent Space end to end: a React + Vite SPA (`urdu-rent-space/`) and a Node/Express + MongoDB API with Socket.IO (`urdu-rent-space-backend/`). Today the frontend deploys to Vercel and the backend to Render (free tier, kept awake by `.github/workflows/keep-alive.yml`). A previous Docker/Kubernetes setup existed, but it was generic boilerplate that didn't match the app (Redis the code never uses, HPA configs, docs describing files that weren't there), so it was removed and this plan starts from scratch.

The goal is a **production-grade** container setup, not just "it runs in Docker": reproducible images built once and deployed anywhere, a fast local dev loop, a hardened production runtime, CI that builds/scans/publishes images, and the operational basics (health checks, graceful shutdown, zero-downtime deploys, backups, logs, runbooks).

Each phase doc follows the same shape: Context → Current State → Goals → Steps → Files → Acceptance Criteria, so any phase can be picked up independently.

## Audit Findings (October 2026)

Facts verified against the codebase that shape the design — phases reference them by ID:

| # | Finding | Impact on Docker design |
|---|---|---|
| A1 | Backend `PORT` defaults to `3001` (`server.js`, `.env.example`); frontend falls back to `http://localhost:5000/api/v1`. | Pick one port (5000) before baking it into images/healthchecks. |
| A2 | Frontend reads 2 env vars — `VITE_API_BASE_URL` (`src/lib/api.ts`, `src/contexts/AuthContext.tsx`) and `VITE_STRIPE_PUBLISHABLE_KEY` (`Payment.tsx`, `Subscription.tsx`, `MyListings.tsx`) — **baked in at build time**. | Runtime config injection so one image works in every environment. |
| A3 | Frontend does **not** use Socket.IO (no `socket.io-client`), though the backend runs a Socket.IO server. | Proxy forwards `/socket.io/` for forward-compat; not on the critical path. |
| A4 | Redis is listed in README / `.env.example` but **no code uses it**; `express-session`, `connect-mongo`, `node-cron` are installed but unused. | No Redis container; remove unused deps (phase 3). |
| A5 | Uploads use `multer.memoryStorage()` → `sharp` → Cloudinary; nothing written to disk; morgan logs to stdout. | API can run stateless with a read-only rootfs. |
| A6 | `/health` always returns 200 — doesn't check MongoDB. Render and the keep-alive workflow use it today. | Add `/health/live` + `/health/ready`; leave `/health` behaviour unchanged. |
| A7 | Shutdown is racy: `config/database.js` has its own `SIGINT` handler calling `process.exit(0)`, competing with `server.js`; no timeout. | One graceful-shutdown routine with a hard timeout. |
| A8 | CORS origins are hardcoded (localhost list + Vercel-preview regex); `trust proxy` hardcoded to 1. | Env-driven origins and proxy-hop count. |
| A9 | Auth cookies use `sameSite: 'none'` in production (5 places in `authController.js`) because SPA and API are cross-site. | Same-origin gateway → configurable `SameSite=Lax`. |
| A10 | `npm run seed` → `src/scripts/seedDatabase.js`, which **does not exist**. Maintenance scripts live in two folders. | Fix/remove; document one-off containers. |
| A11 | `engines.node` is `>=16`; local dev is Node 24; no `.nvmrc`. | Pin Node 22 LTS everywhere. |
| A12 | **No passing quality baseline**: frontend `eslint` → 113 errors; backend `npm run lint` exits 2 (no ESLint config file); backend `jest` exits 1 (no tests); frontend `tsc` → 2 errors. | Fix the baseline before CI can gate on it (phase 3). |
| A13 | **Known vulnerabilities in production deps**: backend 1 critical (`proxy-addr` via express) + 12 high (incl. `sharp`, `mongoose`, `socket.io`/`engine.io`/`ws`, `axios`, `cloudinary`, `path-to-regexp`); frontend 19 high (mostly build-time tooling, but `react-router`/`@remix-run/router` ship in the bundle). | A Trivy/audit gate would fail on day one — remediate first (phase 3). |
| A14 | **Upload size vs memory**: listing create/update accepts 10 files × 10 MB (`upload.array('images', 10)`, `MAX_FILE_SIZE` 10 MB) = up to ~100 MB per request, held fully in API memory; messages/disputes 5 × 10 MB. | Proxy body limits must be ≥ this; API memory limit must budget for concurrent uploads. |
| A15 | Maintenance scripts (`scripts/expireListings.js`, `syncSubscriptions.js`) connect, run, and `process.exit(0/1)` correctly — but nothing schedules them. | Schedule as one-off containers from the host (phase 9). |
| A16 | Both `package-lock.json` and `bun.lockb` exist in the frontend; `npm ci` succeeds against both lockfiles. | Standardize on npm; delete `bun.lockb` and verify Vercel still builds. |
| A17 | `docs/` is in `.gitignore`. | **This plan and the runbooks it calls for would never be committed.** Un-ignore `docs/` (needs your OK). |
| A18 | Production host is now decided: **Oracle Cloud Always Free**, Ampere A1 (ARM, `aarch64`), tenancy region **India West (Mumbai)**, account already card-verified (currently in a Free Trial that will drop to Always Free limits — 2 OCPU / 12 GB RAM tenancy-wide — when the trial ends). No domain; using free DuckDNS subdomains instead. Oracle includes 1 free **reserved (static) public IPv4** per Always Free tenancy. | Every image must run on `linux/arm64`. Allocate the reserved IP once → point two DuckDNS hostnames at it as plain A records (no dynamic-DNS updater needed, since the IP never changes) → Caddy's normal HTTP-01 challenge just works. Oracle's idle-instance reclamation (7-day rolling average CPU/network/memory all <20%) is a real risk for a low-traffic app — mitigation and monitoring covered in phase 7. Oracle's **cloud-level firewall (VCN Security List / NSG) is separate from the host's `iptables`/`ufw`** — both must allow 22/80/443, a common Oracle setup mistake. |

## Target Architecture

```
                        ┌─────────────────────────────────────────────┐
  Browser ──HTTPS──▶    │  edge (Caddy) — TLS, HTTP/2+3, auto-certs   │   prod only
                        └──────────────────────┬──────────────────────┘
                                               │  network: edge
                        ┌──────────────────────▼──────────────────────┐
                        │  web (nginx-unprivileged, read-only)        │
                        │   /            → static SPA (Vite build)    │
                        │   /env.js      → runtime config (tmpfs)     │
                        │   /api/*       → proxy → api:5000           │
                        │   /socket.io/* → proxy (WebSocket)          │
                        └──────────────────────┬──────────────────────┘
                                               │  network: app
                        ┌──────────────────────▼──────────────────────┐
                        │  api (node:22-alpine, non-root, read-only)  │
                        │   Express + Socket.IO, /health/live|ready   │
                        │   (1–2 replicas during zero-downtime deploy)│
                        └──────────────────────┬──────────────────────┘
                                               │  network: data (internal in prod)
                        ┌──────────────────────▼──────────────────────┐
                        │  MongoDB Atlas M0 (prod default, free)      │
                        │  or mongo:7 + named volume (dev / CI)       │
                        └─────────────────────────────────────────────┘
  External SaaS (unchanged): Cloudinary, Stripe, SendGrid, Twilio
  Host: Oracle Cloud Always Free (Ampere A1, arm64) — rentspace.duckdns.org
```

Key properties:
- **Same-origin**: the browser only talks to `web`; `/api` is proxied. No CORS preflights, first-party cookies, no API hostnames in the bundle.
- **Build once, deploy many**: images contain no secrets and no environment-specific URLs.
- **Network segmentation**: `web`/`edge` cannot reach the database network.

## Decisions (recommended defaults — confirm before the phase that needs them)

| Decision | Recommendation | Alternatives | Needed by |
|---|---|---|---|
| Base images | `node:22-alpine` (build + api), `nginxinc/nginx-unprivileged:1.27-alpine` (web) — both ship official `arm64` variants | `node:22-bookworm-slim` if a native module misbehaves on musl under aarch64 | Phase 4 |
| Production database | **MongoDB Atlas M0** (free forever, 512 MB, shared); local `mongo:7` container for dev/CI | Self-host `mongo` on the Oracle VM (saves nothing — Atlas is already free; adds backup burden) | Phase 6 |
| Production host | **Oracle Cloud Always Free**, Ampere A1 (arm64), 2 OCPU / 12 GB RAM tenancy-wide (post-trial), Mumbai region, Docker Compose + Caddy (A18) | Google Cloud e2-micro (1 GB RAM, tighter); keep Render free + Vercel (no same-origin fix, cold starts) | Phase 7 |
| Domain | **No domain** — free DuckDNS subdomains: `rentspace.duckdns.org` (prod), `rentspace-staging.duckdns.org` (staging), each a one-time A record to Oracle's free reserved public IP (no updater needed — the IP is static, A18) | Buy a domain later; DuckDNS names can stay as CNAME targets if so | Phase 7 |
| Image registry | **GHCR** (`ghcr.io/hamza112-a/rent-space-{api,web}`), free for a public repo | Docker Hub | Phase 8 |
| CPU architectures | **`linux/arm64` only**, built natively on free `ubuntu-24.04-arm` GitHub-hosted runners (confirmed free for public repos, no QEMU needed) | Multi-arch if the host ever moves off Oracle | Phase 8 |
| Zero-downtime deploys | **`docker rollout`** plugin for `api` (start new → wait healthy → drain old) | Accept a few seconds of 502s per deploy | Phase 7 |
| Scheduled jobs | **Host systemd timers** running `docker compose run --rm api …` | Ofelia (rejected: needs the Docker socket = root on host) | Phase 9 |
| Redis | **Not included** (A4) | Add when Socket.IO needs multiple instances or caching is introduced | — |
| Plan location | Un-ignore `docs/` so plan + runbooks are versioned (A17) | Move to `infra/docs/` | Now |
| Oracle idle-reclaim mitigation | Keep a small always-on background load (health-check pings, scheduled jobs) and monitor via phase 9's uptime checks; accept the small risk rather than converting to PAYG purely to disable it (A18) | Convert tenancy to Pay-As-You-Go (still $0 while under Always Free limits, but makes the card live for overage) | Phase 7 |

## Phase Order

Ordering rule: code and config changes first, then a passing quality baseline, then images, then environments, then automation and operations.

1. **[01-app-readiness.md](01-app-readiness.md)** — Code changes so the app behaves correctly in containers: port, health endpoints, graceful shutdown, configurable CORS/cookies/proxy hops, SPA runtime config.
2. **[02-config-and-secrets.md](02-config-and-secrets.md)** — One validated env contract, accurate `.env.example` files, secrets policy. Comes before images/compose because both are built on this contract.
3. **[03-quality-baseline.md](03-quality-baseline.md)** — Make lint/typecheck/tests pass, remediate vulnerable dependencies, remove unused deps and the extra lockfile — so CI gates and image scans can be blocking from day one.
4. **[04-backend-image.md](04-backend-image.md)** — Production Dockerfile for the API.
5. **[05-frontend-image.md](05-frontend-image.md)** — SPA build served by hardened read-only nginx, runtime `env.js`, API/WebSocket proxy, caching and security headers.
6. **[06-compose-local-dev.md](06-compose-local-dev.md)** — One-command local stack with Compose Watch hot reload and local MongoDB.
7. **[07-compose-production.md](07-compose-production.md)** — Caddy TLS edge, segmentation, hardening, limits, zero-downtime deploys, staging, cutover from Vercel/Render.
8. **[08-ci-cd.md](08-ci-cd.md)** — GitHub Actions: verify on PRs, publish signed-off images to GHCR, gated deploy with automatic rollback.
9. **[09-operations.md](09-operations.md)** — Scheduled jobs, one-off scripts, backups/restore, structured logs, monitoring, runbooks.
10. **[10-verification-signoff.md](10-verification-signoff.md)** — End-to-end verification and the final sign-off checklist.

Phases 1–6 need no decisions from the table above except the database version; phases 7–9 build on the Oracle/DuckDNS/Atlas M0 decisions above, now settled.

## Cross-Cutting Principles

- **No secrets in images or git.** Secrets arrive at runtime; `.dockerignore` excludes every `.env*` except examples.
- **Pin versions.** Base images pinned to major.minor (digests updated by Dependabot); `npm ci` from lockfiles only.
- **Least privilege.** Non-root users, read-only root filesystems, `cap_drop: [ALL]`, `no-new-privileges`, no Docker socket in any container.
- **Health-driven orchestration.** Every service has a healthcheck; `depends_on: condition: service_healthy`, never sleeps.
- **Twelve-factor.** Config via env, logs to stdout, stateless processes, fast startup, graceful shutdown.
- **Dev/prod parity.** Same Dockerfiles with different targets/overlays — not separate hand-maintained setups.
- **Measure, then budget.** Image size and memory targets are set from the first real build/load test, then enforced in CI.

## Plan Review Log

**2026-10-06 — first review.** Changes from the initial draft:
- Verified assumptions against the code and added findings A12–A17 (broken lint/test baseline, vulnerable deps, 100 MB in-memory uploads, docs folder git-ignored).
- New phase 3 (quality baseline); config & secrets moved from phase 6 to phase 2. Everything after is renumbered.
- Frontend image: fixed a conflict between the read-only rootfs and the runtime-generated `env.js`/nginx config (all generated files now live on tmpfs); fixed the upstream so it stays dynamic after envsubst; body limit raised to match A14.
- Compose: `build:` moved out of the base file (the prod server never needs source); dev no longer publishes a port from an `internal` network (Docker doesn't allow that).
- Production: added zero-downtime deploys, staging, Atlas IP allow-list, Docker-bypasses-UFW warning, `FRONTEND_URL` for email links, env-file permissions for a non-root deploy user, memory budget for uploads.
- CI: amd64-only by default (no slow QEMU builds); Trivy can't see JS bundled in `dist/`, so frontend deps are gated by `npm audit`/Dependabot instead.
- Ops: replaced Ofelia (needs the Docker socket) with host systemd timers.
- `/health` keeps its current behaviour so Render isn't affected during migration.

**2026-10-07 — host decided.** Added finding A18 and locked in the previously-open decisions: production host is the user's existing Oracle Cloud Always Free tenancy (Ampere A1, arm64, Mumbai region, card-verified); no domain — DuckDNS free subdomains instead, pointed at Oracle's free reserved (static) public IP, so no dynamic-DNS updater is needed; database stays MongoDB Atlas M0 (free). Consequences propagated into phases 4/5 (arm64-compatible base images, verify `sharp` on aarch64), phase 7 (reserved-IP provisioning, both Oracle firewall layers, Caddy + DuckDNS hostnames instead of a bought domain, Oracle idle-reclaim mitigation and monitoring), and phase 8 (native `ubuntu-24.04-arm` GitHub runners confirmed free for public repos — build arm64 only, no QEMU, no amd64 build to maintain).

## Status

- [x] Phase 1: App readiness
- [x] Phase 2: Config & secrets
- [x] Phase 3: Quality & dependency baseline
- [x] Phase 4: Backend image
- [x] Phase 5: Frontend image
- [x] Phase 6: Compose — local dev
- [~] Phase 7: Compose — production — config/runbook written & locally validated; actual server provisioning is a manual step for the repo owner (see phase 7's "Results")
- [~] Phase 8: CI/CD — workflows written & locally validated (actionlint, a real compose.ci.yaml smoke-test run); GitHub-side secrets/environments/branch protection are a manual step (see phase 8's "Results")
- [~] Phase 9: Operations — logging migration done & verified; systemd units/backup script/runbooks written & syntax-checked; actual deployment and third-party monitoring accounts are manual (see phase 9's "Results")
- [~] Phase 10: Verification & sign-off — every locally-verifiable check run for real (resilience, security, performance); server-dependent items tracked individually in the final sign-off checklist
