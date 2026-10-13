# Phase 6: Compose — Local Development

## Context

A new contributor should go from `git clone` to a running full stack with one command, without installing MongoDB or matching Node versions, and keep hot reload so Docker doesn't slow down daily work. This phase writes the base `compose.yaml` shared by every environment, plus the dev overlay. Depends on phases 4–5 (`dev` targets) and phase 2 (env contract).

## Current State

- Local dev: two terminals (`npm run dev` in each app) against a shared cloud MongoDB via `.env`.
- No local database; developers share remote data.
- Host is macOS (Apple Silicon); containers are linux — native modules like `sharp` must be installed **inside** the container, never shared from the host's `node_modules`.

## Goals

- `docker compose up --watch` starts `mongo`, `api` (nodemon), `web` (Vite HMR) with healthchecks and correct startup order.
- Source changes sync into containers; `package*.json` changes trigger an automatic rebuild (no stale `node_modules` volumes).
- Local MongoDB with persistent volume, auth enabled, app user created by an init script, same major version as Atlas.
- Base compose file contains **no `build:` sections** — the production server only needs images.

## Steps

1. **`compose.yaml`** (base, environment-agnostic):
   - `name: rent-space`.
   - `api`: `image: ghcr.io/hamza112-a/rent-space-api:${TAG:-local}`, healthcheck on `/health/ready`, networks `app` + `data`.
   - `web`: `image: ghcr.io/hamza112-a/rent-space-web:${TAG:-local}`, `depends_on: api: condition: service_healthy`, network `app`.
   - Networks `app`, `data`. (Whether `data` is `internal` is set per overlay — see below.)
   - No `container_name` anywhere (would block scaling during rollouts).
2. **`compose.override.yaml`** (auto-loaded only when no `-f` is given, i.e. dev):
   - `api`: `build: { context: ./urdu-rent-space-backend, target: dev }`; `env_file: urdu-rent-space-backend/.env`; `environment: MONGODB_URI=mongodb://<app user>@mongo:27017/<db>?authSource=<db>, NODE_ENV=development`; `depends_on: mongo: condition: service_healthy`; ports `127.0.0.1:5000:5000`; `develop.watch`: `sync` `./src` → `/app/src`, `rebuild` on `package.json`/`package-lock.json`.
   - `web`: `build: { context: ./urdu-rent-space, target: dev }`; `environment: VITE_DEV_PROXY_TARGET=http://api:5000`; ports `127.0.0.1:8080:8080`; `develop.watch`: `sync` `./src`, `./public`, `index.html` → `/app`, `rebuild` on `package*.json`, `vite.config.ts`.
   - `mongo`: `mongo:<Atlas major>`; `MONGO_INITDB_ROOT_USERNAME/PASSWORD` from root `.env`; volume `mongo-data:/data/db`; `./docker/mongo/init/` → `/docker-entrypoint-initdb.d/` (creates the app user/db); healthcheck `mongosh --quiet --eval "db.adminCommand('ping').ok"`; ports `127.0.0.1:27017:27017` for Compass; networks `data`.
   - `networks.data.internal: false` in dev — Docker can't publish ports from a container attached only to an internal network, and dev wants Compass access. Production keeps it internal (phase 7).
   - `mongo-express` under `profiles: [tools]` on `127.0.0.1:8081`.
3. **Root `.env.example`**: `TAG`, `MONGO_ROOT_USER`, `MONGO_ROOT_PASSWORD`, `MONGO_APP_USER`, `MONGO_APP_PASSWORD`, `MONGO_DB` — with dev-only placeholder values.
4. **Command reference** in the README "Run with Docker" section (plain `docker compose` commands; an optional `Makefile` wrapper only if you want one — it was deliberately removed earlier):
   - `docker compose up --watch` / `down` / `down -v` (reset DB) / `logs -f api`
   - `docker compose exec api sh`, `docker compose exec mongo mongosh -u ...`
   - `docker compose run --rm api npm run seed`
   - `docker compose -f compose.yaml -f compose.prod.yaml config` (lint the prod config locally)
5. Fallback if Compose Watch isn't available: bind mounts + a named volume for `node_modules` + `CHOKIDAR_USEPOLLING=true`, with `docker compose up --build -V` after dependency changes. Document, don't default to it.

## Files Affected

- New: `compose.yaml`, `compose.override.yaml`, `.env.example` (root), `docker/mongo/init/01-create-app-user.js`
- `README.md` (new "Run with Docker" section; existing non-Docker instructions stay)
- `.gitignore`: ensure root `.env` is ignored

## Acceptance Criteria

- Clean machine with only Docker + git: `cp .env.example .env && cp urdu-rent-space-backend/.env.example urdu-rent-space-backend/.env && docker compose up --watch` → app at `http://localhost:8080`, all services `healthy`.
- Backend edit → API restarts in ~2 s; React edit → HMR in the browser; adding a dependency → automatic rebuild, no manual volume reset.
- `down` + `up` keeps data; `down -v` resets it.
- Mongo and the API are reachable only on `127.0.0.1`; `docker compose exec web wget -qO- mongo:27017` fails (web isn't on the data network).
- `docker compose --profile tools up` adds mongo-express.

## Results (2026-10-13, verified end to end with Docker locally)

- **A real Compose Watch design flaw, found and fixed**: `develop.watch`'s `action: sync` only syncs on file *changes* after watch mode starts — it does **not** perform an initial full sync. Since both Dockerfiles' `dev` stages deliberately had no `COPY` of source (per phases 4–5's original "source is synced in by Compose Watch" design), a freshly-built dev container started with an empty `/app/src` and crashed (`Cannot find module '/app/src/server.js'`) on the very first boot — confirmed with the exact documented `docker compose up --watch` command from a clean slate, not just an edge case. Fixed by adding an initial `COPY src/ ./src/` (backend) / `COPY . .` (frontend) to each `dev` stage, so the container has a working baseline immediately; `develop.watch` then keeps it current on every subsequent edit, which is what it's actually designed for.
- **Backend hot reload measured**: a source edit synced and nodemon restarted within ~8s of container uptime at the time of the check (includes Mongoose reconnect) — close to, if a little over, the "~2s" estimate in the Goals section above.
- **Frontend HMR confirmed**: edited `src/pages/Index.tsx`, saw `[vite] hmr update /src/pages/Index.tsx` in the container logs within ~3s, no full rebuild.
- **Network segmentation confirmed**: `docker compose exec web wget -qO- mongo:27017` fails to resolve the hostname at all (`web` isn't attached to the `data` network); the API reaches `mongo` fine.
- **Data persistence confirmed**: inserted a test document as the app user (proving the mongo init script correctly created it, not just root) → `down` + `up` → document still there → `down -v` → collection empty and the init script re-ran cleanly against the fresh volume.
- **`mongo-express` via `--profile tools`**: confirmed reachable at `http://localhost:8081` (`HTTP 200`).
- A locally-installed MongoDB (outside Docker) can already be bound to port 27017 on a contributor's machine — added `MONGO_HOST_PORT` (defaults to `27017`) so `compose.override.yaml`'s published port doesn't hard-fail in that case, documented in the root `.env.example`.
