# Phase 9: Operations

## Context

A deployment is only industry-ready if it can be run day to day: scheduled jobs actually run, data can be restored, logs can be searched, someone is alerted when it's down, and upgrades/rollbacks are routine. This phase covers those pieces for the Compose-on-a-VPS target. With MongoDB on Atlas (default), backups reduce to verifying Atlas snapshots plus a periodic independent export.

## Current State

- `scripts/expireListings.js` and `scripts/syncSubscriptions.js` connect, run, and exit 0/1 correctly (A15), but nothing schedules them. One-off scripts: `scripts/makeSuperAdmin.js`, `resetPassword*.js`, `createTestUsers.js`, `src/scripts/*` (migrations/backfills).
- Logs: morgan + `console.*`, unstructured.
- Monitoring: only the keep-alive ping.

## Goals

- Scheduled jobs run as short-lived containers from the **same API image**, triggered by the host, without giving any container the Docker socket.
- One documented pattern for every one-off/migration script, including how migrations fit into deploys.
- Automated, encrypted, off-site backups with a **tested** restore.
- Structured JSON logs with request IDs and secret redaction.
- External uptime monitoring + alerting; error tracking.
- Runbooks for deploy, rollback, restore, secret rotation, incidents.

## Steps

1. **Scheduled jobs** — host systemd timers (rejected alternative: Ofelia, which needs `/var/run/docker.sock` mounted — root-equivalent access that contradicts the hardening in phase 7):
   - `rent-space-expire-listings.timer` (hourly) → `docker compose -p rent-space -f compose.yaml -f compose.prod.yaml run --rm --no-deps api node scripts/expireListings.js`.
   - `rent-space-sync-subscriptions.timer` (every 6 h) → `... node scripts/syncSubscriptions.js`.
   - `Persistent=true` so missed runs execute after a reboot; failures (non-zero exit) visible via `systemctl status` / journald and alerted through a heartbeat monitor (e.g. Healthchecks.io ping on success).
   - Confirm each script is idempotent and safe to run concurrently with the API.
2. **One-off commands & migrations** (`docs/docker/runbooks/one-off-commands.md`): `docker compose run --rm api node scripts/makeSuperAdmin.js <email>`, password resets, seed, and migrations (`npm run migrate:role-profiles`, `backfill:listing-pricing`, `activate:pending-listings`). Rule: migrations must be backward-compatible with the previous release (expand → deploy → contract), run before the API rollout, and be idempotent.
3. **Backups**:
   - Atlas (default): confirm the cluster tier includes continuous backup/snapshots and their retention; plus a weekly `mongodump --archive --gzip` run from a one-off container → encrypted with `age` → uploaded to S3-compatible storage (Backblaze B2 / Cloudflare R2), retention 4 weekly + 6 monthly.
   - Self-hosted (`selfhosted-db` profile): the same dump job daily (7 daily / 4 weekly / 6 monthly).
   - Host files: `/etc/rent-space/` env files and the `caddy-data` volume (certificates) included in an encrypted host backup.
   - **Restore drill** (`docs/docker/runbooks/restore.md`): restore the latest dump into a scratch database, point a staging API at it, verify; record RTO/RPO. Repeat quarterly.
4. **Logging**: replace morgan + `console.*` with `pino` + `pino-http` — JSON to stdout, reuse nginx's `X-Request-ID` as the request ID, redact `authorization`, `cookie`, `set-cookie`, `password`, `token`, card fields; `pino-pretty` in dev only. Log rotation already set in phase 7. Optional shipping to Grafana Loki / Better Stack / Axiom via a Vector or Promtail container that reads the json-file logs read-only.
5. **Monitoring & alerting**:
   - External uptime checks (UptimeRobot / Better Stack, both free for this scale) on `https://rentspace.duckdns.org/health/ready`, the homepage, and `https://rentspace-staging.duckdns.org`, with email/Telegram/Slack alerts. This doubles as an early warning for Oracle idle-reclamation (phase 7, step 6) — if the VM is reclaimed, this is what notices first.
   - Heartbeat checks for the scheduled jobs and the backup job.
   - Error tracking: Sentry in API and SPA (SPA DSN via `env.js`), release-tagged with the image SHA.
   - Host: disk-usage and memory alerts (Docker images and logs are the usual disk-fillers); optional `monitoring` profile with cAdvisor + node-exporter + Prometheus + Grafana later.
6. **Runbooks** (`docs/docker/runbooks/`): `deploy.md`, `rollback.md` (redeploy a previous `sha-` tag with `docker rollout`), `restore.md`, `rotate-secrets.md`, `incident.md` (health → logs → last deploy → rollback → communicate), `one-off-commands.md`, plus `server-setup.md` from phase 7.
7. **Housekeeping**: image prune keeping the last 3 tags; Dependabot PRs reviewed weekly; quarterly restore drill and accepted-risks review (phase 3).

## Files Affected

- New: `docker/systemd/*.service` + `*.timer`, backup job script, `docs/docker/runbooks/*.md`, `urdu-rent-space-backend/src/utils/logger.js`
- `urdu-rent-space-backend/src/app.js` / `server.js` (logger), `package.json` (add pino; remove `morgan`)

## Acceptance Criteria

- Both timers run on schedule; a forced failure produces an alert within one interval.
- An off-site backup newer than 7 days exists, and the restore drill has been completed with recorded timings.
- API logs are single-line JSON with request IDs matching nginx; no tokens, cookies, or passwords appear (verified by grepping a day of logs).
- Stopping `api` triggers an uptime alert within 5 minutes.
- Someone other than the author follows `rollback.md` alone and restores the previous version in under 5 minutes.
