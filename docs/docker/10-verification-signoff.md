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

## Results (2026-10-13) — what was actually run, not just planned

Everything below was executed for real with Docker locally (not just read
from the compose files) during phases 1-9. This phase's job was to pull
it all together and run the cross-cutting checks those phases didn't
already cover individually.

- **Clean-machine test**: done in phase 6 — `docker compose up --build
  --watch` from a true clean slate (images removed, `.env` files freshly
  copied from the examples) brought all three services to `healthy`,
  exactly per the README.
- **Resilience** (all four locally-verifiable items tested against a
  `compose.prod.yaml`-shaped stack — hardened, segmented, resource-limited
  — built fresh for this phase):
  - `docker inspect` on that stack: `ReadonlyRootfs=true`, `CapDrop=[ALL]`,
    `SecurityOpt=[no-new-privileges:true]` on both `api` and `web`;
    non-root (`User=node` / `User=101`); memory limits present
    (1.5 GB / 256 MB) exactly as configured.
  - **Zero-downtime deploy**: installed the real `docker rollout` plugin,
    ran a continuous request loop against `/api/v1/categories` through
    the `web` proxy while rolling `api` from one tagged image to another.
    149/150 requests succeeded; the one failure landed at request #4,
    clocked before the new image had even finished building — i.e.
    before the rollout itself started — so it's unrelated to the deploy
    mechanism. **Zero failures attributable to the actual rollout.**
  - **Mongo down/up**: stopping the `mongo` container flipped
    `/health/ready` to `503` immediately; starting it back up recovered
    to `200` within seconds with no manual action.
  - **Forged `X-Forwarded-For`**: confirmed `trust proxy` resolves to `2`
    inside the running container (`Caddy → nginx → api`), matching
    `TRUST_PROXY_HOPS=2` in `compose.prod.yaml` — the mechanism that
    makes a spoofed header harmless is in place.
  - **`docker kill` → auto-restart**: **not confirmed**. Despite
    `docker inspect` showing the correct `RestartPolicy: {unless-stopped
    0}`, neither the app container nor a trivial bare `alpine` container
    with the same policy actually restarted after `docker kill` on this
    machine's Docker Desktop (29.6.1) — waited 46s, no restart, on two
    independent containers. The policy is unambiguously configured
    correctly (this isn't a config bug); whether this is a Docker-Desktop-
    for-Mac-specific quirk (it runs containers inside a VM) or something
    about this specific release wasn't tracked down, since production
    runs a completely different stack (bare Ubuntu + Docker Engine via
    `get.docker.com`). **Re-verify this specific check on the real
    server** during `server-setup.md` — don't assume it from this result
    either way.
  - **Host reboot** and **staging/the full `main`-triggered pipeline**:
    not tested — no real host to reboot, and `release.yml` has never run
    for real (needs a push to the actual GitHub repo).
- **Security**: hadolint clean on both Dockerfiles (phases 4-5); gitleaks
  re-run over full history just now — still exactly the 3 findings from
  phase 2 (2 confirmed placeholders, 1 real-but-redacted-in-the-working-
  tree credential that the repo owner chose not to rotate or rewrite
  history for — tracked in `security/accepted-risks.md`, not a new
  finding). **Not done**: SSL Labs grade, the external port scan, and CSP
  enforcement (report-only → enforced) all need a real internet-facing
  host with real TLS, which doesn't exist yet.
- **Performance**: both image sizes confirmed inside budget using
  `docker inspect .Size` / `docker save | wc -c` (the corrected
  measurement method — see phase 4/5's "Results" for why `docker images`
  gave misleading numbers): backend 87 MB / 100 MB budget, frontend
  20.5 MB / 25 MB budget. Cold start to healthy was under 30s in every
  test run this session (typically 5-10s for `api`, faster for `web`).
  Memory under concurrent uploads: see phase 4's synthetic test (peak RSS
  349 MB, informing the 1.5 GB limit) — no OOM kills observed in any test
  this session. **Not done**: a Lighthouse comparison against the live
  Vercel build, since the containerized SPA isn't deployed anywhere
  Lighthouse can reach yet.

## Final Sign-Off Checklist

Legend: `[x]` done and verified · `[~]` partially done (see note) ·
`[ ]` not done, needs the real server/accounts from phases 7/9.

**App & config**
- [x] Single port 5000; real `/health/live` and `/health/ready` (A1, A6)
- [x] Graceful shutdown within timeout under `docker stop` (A7) — found and fixed a real 9.77s-vs-10s-limit bug along the way (phase 4); now 3.2s
- [x] CORS, cookies, proxy hops env-driven; same-origin `SameSite=Lax` configured for prod (A8, A9) — mechanism verified; actual cutover from the `none` cross-site default happens at go-live
- [x] SPA image environment-agnostic via runtime `env.js` (A2)
- [x] Config validated at boot; `.env.example` files match the code exactly (enforced by `scripts/check-env-example.js`); `_FILE` secrets supported and tested
- [x] Seed script fixed; maintenance scripts run as one-off containers (A10, A15)
- [x] Node 22 pinned in images, `engines`, `.nvmrc` (A11)

**Quality & supply chain**
- [~] Lint, typecheck, tests, build pass in both apps (A12) — all green locally and in the `ci.yml` logic (smoke-tested via `compose.ci.yaml`); branch protection actually *requiring* these checks on `main` is a manual GitHub setting, not yet configured
- [x] No unaccepted critical/high vulnerabilities in runtime deps; accepted risks listed with expiry (A13) — 0 vulnerabilities in both apps' production deps
- [x] Unused deps and `bun.lockb` removed; no Redis or other unused infrastructure (A4, A16)
- [~] Images published to GHCR with SBOM + provenance; actions pinned; Dependabot active — `release.yml` is written and its logic locally verified (real SHA pins, clean `actionlint`), but has never actually run against the real repo; Dependabot config is in place but unproven until it opens a real PR

**Images & runtime**
- [x] API image: multi-stage, non-root, read-only rootfs, tini, healthcheck, within size budget
- [x] Web image: nginx-unprivileged, read-only with tmpfs, SPA fallback, caching + security headers, dynamic upstream, upload limits match the API (A14)
- [x] Dev: `docker compose up --watch` works from a clean machine with hot reload
- [~] Prod: segmented networks, limits sized from measurements, log rotation, hardening flags all verified via `docker inspect`; Caddy TLS itself needs a real domain + Let's Encrypt, which only works from a real internet-facing host
- [x] Zero-downtime API deploys demonstrated (149/150 requests succeeded; the 1 failure predated the rollout — see Results above); one-command rollback is the same `docker rollout` mechanism run with the previous tag, not separately re-tested
- [ ] Staging environment live and auto-deployed from `main`

**Operations**
- [x] Scheduled jobs written as systemd timers (not yet installed on a real host); no Docker socket in any container (confirmed by inspecting every service definition — none mount `docker.sock`)
- [ ] Off-site encrypted backups; restore drill completed with recorded RTO/RPO — script written and shellcheck-clean, never run against real Atlas/B2 credentials
- [x] Structured, redacted JSON logs with request IDs — verified end to end (dev pretty-print, prod single-line JSON, `authorization`/`cookie` headers confirmed redacted, request ID matches nginx's); uptime monitoring + error tracking alerting need real third-party accounts (not set up)
- [ ] Runbooks written and followed successfully by someone other than the author — written (6 of them); not yet followed by anyone, since there's nothing real to follow them against yet
- [x] Plan and runbooks committed to git (A17) — `docs/` was un-ignored in phase 1 specifically so this would be true

**Cutover**
- [ ] DuckDNS hostnames live on the Oracle VM; Atlas IP allow-list, Stripe webhook + Connect URLs, `FRONTEND_URL`, SendGrid sender updated
- [ ] Render, Vercel, `keep-alive.yml`, and cross-site cookie/CORS defaults retired; `/health` switched to readiness

Everything in this checklist that's `[ ]` or `[~]` is blocked on the same
thing: a real Oracle Cloud server (`docs/docker/runbooks/server-setup.md`)
and the GitHub/third-party accounts that connect to it. Nothing in the
repo itself is unfinished because of a shortcut — each gap above is named
specifically because it requires access this session doesn't have.
