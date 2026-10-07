# Phase 10: Verification & Sign-Off

## Context

The final phase proves the whole system works end to end in containers, locally and on staging/production, and confirms every audit finding in [00-overview.md](00-overview.md) was actually resolved — not just planned. Nothing is "done" until it has been run.

## Steps

1. **Clean-machine test**: on a fresh VM with only Docker and git, follow only the README to bring up the dev stack. Fix the docs for any step that needed tribal knowledge.
2. **Functional walk-through** on staging (and the dev stack):
   - Register → OTP/email (SendGrid) → login → reload (refresh-token flow) → logout.
   - Create a listing with 10 near-max-size images (~95 MB) → appears in search with filters.
   - Booking → Stripe test payment → webhook marks payment completed → PaymentSuccess page.
   - Messages with attachments, dispute with evidence, subscription purchase, admin panel pages, owner/buyer switching, Urdu (RTL) locale, password-reset email link points at `rentspace.duckdns.org`.
3. **Resilience**:
   - Deploy during a continuous request loop → zero failed requests (`docker rollout`).
   - Stop Mongo (self-hosted/CI) or block Atlas → `/health/ready` 503, recovery without manual action when it returns.
   - `docker kill` the API → restarts automatically; `web` keeps serving the SPA meanwhile.
   - Reboot the host → everything returns (`restart: unless-stopped`), certificates persist, timers resume.
   - Roll back to the previous tag via the runbook.
4. **Security**: Trivy clean (or accepted-risks only), Hadolint clean, `docker inspect` hardening flags, only 22/80/443 reachable, SSL Labs grade A, security headers present, CSP switched from Report-Only to enforced with no console violations, forged `X-Forwarded-For` ignored, gitleaks clean on full history.
5. **Performance**: image sizes within budget; cold start to healthy < 30 s; API memory under concurrent max-size uploads within its limit (no OOM kills in `docker inspect`); Lighthouse on the containerized SPA no worse than the Vercel build.

## Final Sign-Off Checklist

**App & config**
- [ ] Single port 5000; real `/health/live` and `/health/ready` (A1, A6)
- [ ] Graceful shutdown within timeout under `docker stop` (A7)
- [ ] CORS, cookies, proxy hops env-driven; prod runs same-origin with `SameSite=Lax` (A8, A9)
- [ ] SPA image environment-agnostic via runtime `env.js` (A2)
- [ ] Config validated at boot; `.env.example` files match the code exactly; `_FILE` secrets supported
- [ ] Seed script fixed; maintenance scripts run as one-off containers (A10, A15)
- [ ] Node 22 pinned in images, `engines`, `.nvmrc` (A11)

**Quality & supply chain**
- [ ] Lint, typecheck, tests, build pass in both apps and are required CI checks (A12)
- [ ] No unaccepted critical/high vulnerabilities in runtime deps; accepted risks listed with expiry (A13)
- [ ] Unused deps and `bun.lockb` removed; no Redis or other unused infrastructure (A4, A16)
- [ ] Images published to GHCR with SBOM + provenance; actions pinned; Dependabot active

**Images & runtime**
- [ ] API image: multi-stage, non-root, read-only rootfs, tini, healthcheck, within size budget
- [ ] Web image: nginx-unprivileged, read-only with tmpfs, SPA fallback, caching + security headers, dynamic upstream, upload limits match the API (A14)
- [ ] Dev: `docker compose up --watch` works from a clean machine with hot reload
- [ ] Prod: Caddy TLS, segmented networks, limits sized from measurements, log rotation, hardening flags
- [ ] Zero-downtime API deploys and one-command rollback demonstrated
- [ ] Staging environment live and auto-deployed from `main`

**Operations**
- [ ] Scheduled jobs on systemd timers with heartbeat alerts; no Docker socket in any container
- [ ] Off-site encrypted backups; restore drill completed with recorded RTO/RPO
- [ ] Structured, redacted JSON logs with request IDs; uptime monitoring + error tracking alerting
- [ ] Runbooks written and followed successfully by someone other than the author
- [ ] Plan and runbooks committed to git (A17)

**Cutover**
- [ ] DuckDNS hostnames live on the Oracle VM; Atlas IP allow-list, Stripe webhook + Connect URLs, `FRONTEND_URL`, SendGrid sender updated
- [ ] Render, Vercel, `keep-alive.yml`, and cross-site cookie/CORS defaults retired; `/health` switched to readiness
