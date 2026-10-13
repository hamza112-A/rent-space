# Phase 7: Compose — Production

## Context

This phase turns the base `compose.yaml` into a production deployment on the user's **Oracle Cloud Always Free** Ampere A1 VM (arm64, Mumbai region, A18) — no bought domain, free DuckDNS subdomains instead. It adds TLS, hardening, limits, zero-downtime deploys, a staging environment, and the cutover from Vercel + Render. The server pulls pre-built arm64 images from GHCR and never builds. The same images could later move to a different host (paid VPS, Render, Kubernetes) unchanged — only the Caddyfile's hostnames and this overlay's env values would need to change.

## Current State

- Production: SPA on Vercel, API on Render free tier (cold starts, warmed by a cron ping), MongoDB on Atlas.
- Cross-site setup forces `SameSite=None` cookies and a CORS allow-list (A8, A9).
- `FRONTEND_URL` is used to build links in emails (password reset, verification) and as a CORS origin.
- Oracle tenancy: Always Free Ampere A1 (2 OCPU / 12 GB RAM pool once the current Free Trial ends), Mumbai region, card already verified; no VM created yet; no reserved public IP allocated yet.

## Goals

- `compose.prod.yaml` overlay: `docker compose -f compose.yaml -f compose.prod.yaml up -d`.
- **Caddy** edge: automatic Let's Encrypt TLS for the DuckDNS hostnames, HTTP→HTTPS, HSTS, HTTP/2+3. Only Caddy publishes ports.
- Hardened containers: `read_only`, tmpfs, `cap_drop: [ALL]`, `no-new-privileges`, non-root.
- Resource limits from phase 4/5 measurements (12 GB headroom means these are safety limits, not a scarcity constraint), `restart: unless-stopped`, log rotation on every service.
- **Zero-downtime API deploys** via `docker rollout`.
- **Staging** on the same VM as a separate compose project, its own DuckDNS hostname.
- Same-origin cookies (`COOKIE_SAMESITE=lax`) after cutover.
- A documented, monitored mitigation for Oracle's idle-instance reclamation.

## Steps

1. **Provision the Oracle VM** (one-time, done in the console/CLI before any compose file matters):
   - Create one `VM.Standard.A1.Flex` instance: 2 OCPU / 12 GB RAM (the whole Always Free ARM pool — one instance keeps it simple; splitting into two smaller instances is unnecessary since staging runs as a second compose project on the same box), Ubuntu 24.04 (arm64) or Oracle Linux 9 (arm64), boot volume within the free 200 GB block-storage allowance.
   - Allocate a **reserved (static) public IPv4** (free, A18) and attach it to the instance — this replaces needing any dynamic-DNS updater.
   - Open **both** firewall layers for 22/80/443: the VCN **Security List** (or a Network Security Group) *and* the instance OS firewall (Ubuntu images ship with `iptables` rules via `netfilter-persistent`/`ufw` that block inbound by default — Oracle's images are notorious for this double-firewall trap, A18).
   - DNS: in DuckDNS, point `rentspace` and `rentspace-staging` at the reserved IP (plain A record, update once, done).
2. **`compose.prod.yaml`**:
   - `edge`: `caddy:2-alpine` (official image publishes arm64); ports `80:80`, `443:443`, `443:443/udp`; `docker/caddy/Caddyfile` (ro); volumes `caddy-data`, `caddy-config`; env `PROD_HOSTNAME=rentspace.duckdns.org`; network `edge`.
   - `web`: `read_only: true`, `tmpfs: ["/tmp:uid=101,gid=101"]`, env `APP_STRIPE_PUBLISHABLE_KEY`, `NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1`; networks `edge` + `app`; limits ~0.5 CPU / 256 MB (generous — 12 GB total means no need to shave this tight).
   - `api`: `env_file: /etc/rent-space/${STACK:-prod}/api.env`; `environment: TRUST_PROXY_HOPS=2, COOKIE_SAMESITE=lax, COOKIE_SECURE=true`; `read_only: true`, `tmpfs: ["/tmp"]`; `stop_grace_period: 15s` (> 10 s app shutdown timeout); memory limit from the phase 4 upload measurement plus headroom (e.g. 1.5 GB — cheap to be generous on this host); networks `app` + `data`.
   - All services: `cap_drop: [ALL]` (Caddy gets `NET_BIND_SERVICE` back), `security_opt: ["no-new-privileges:true"]`, `restart: unless-stopped`, `logging: { driver: json-file, options: { max-size: 10m, max-file: "5" } }`.
   - `networks.data.internal: true` (Atlas is reached over `app`'s outbound route; `data` only matters for the optional self-hosted Mongo profile, which this host doesn't need since Atlas M0 is free).
3. **`docker/caddy/Caddyfile`**:
   ```
   {$PROD_HOSTNAME} {
     encode zstd gzip
     reverse_proxy web:8080
     header Strict-Transport-Security "max-age=31536000; includeSubDomains"
   }
   ```
   (No `www.` redirect block — DuckDNS subdomains don't have a bare-apex/`www` pair.) Caddy ≥2.5 overwrites (not appends) a client-supplied `X-Forwarded-For` from untrusted sources, so `TRUST_PROXY_HOPS=2` (Caddy → nginx → api) yields the real client IP without spoofing.
4. **Zero-downtime deploys**: install the `docker rollout` CLI plugin on the host. Deploy = `docker compose pull` → `docker rollout -f compose.yaml -f compose.prod.yaml api` (starts a second `api`, waits for healthy, drains the old one; nginx's dynamic DNS from phase 5 picks up the change) → `docker compose up -d web edge` (quick restart, rarely changes). Accept that `web`/`edge` restarts cause ~1 s blips.
5. **Staging**: second compose project on the **same VM** (12 GB RAM easily fits both stacks), `docker compose -p rent-space-staging --env-file /etc/rent-space/staging/compose.env -f compose.yaml -f compose.prod.yaml up -d`, its own Caddy block/hostname (`rentspace-staging.duckdns.org`), its own Atlas database/user and Stripe **test** keys. Staging is what phase 8 deploys to automatically; prod is gated.
6. **Oracle idle-instance reclamation mitigation** (A18): Oracle may reclaim a VM if, over a 7-day window, CPU, network, and memory utilization are *all* under 20%. A low-traffic marketplace plausibly trips this. Mitigations, in order of preference:
   - The phase 9 systemd timers (hourly/6-hourly jobs) and external uptime checks already generate periodic real activity — monitor whether this alone keeps utilization visibly above zero; it may not reach 20% by itself.
   - Add a lightweight synthetic-traffic cron (e.g. a script that exercises a couple of real endpoints every few minutes) if monitoring shows utilization flatlining.
   - If reclamation still occurs, convert the tenancy to Pay-As-You-Go (stays $0 while under Always Free limits — the card is already verified) to disable reclamation entirely; this is the documented, supported fix.
   - Either way, the uptime monitor from phase 9 will alert immediately if the VM disappears, and `server-setup.md` (next step) documents full VM recreation from the compose files + Atlas + GHCR images, so a reclamation is a recoverable incident, not data loss.
7. **Server bootstrap runbook** (`docs/docker/runbooks/server-setup.md`): the provisioning steps from step 1; Docker Engine + compose plugin + `docker rollout`; non-root `deploy` user in the `docker` group; SSH key-only; **both firewall layers** opened for 22/80/443 (VCN Security List/NSG *and* OS-level `ufw`/`iptables`) — and the warning that Docker-published ports bypass the OS firewall, which is why nothing except Caddy publishes; unattended security upgrades; `docker login ghcr.io` with a read-only token; `/etc/rent-space/{prod,staging}/api.env` owned by `deploy`, mode 600; the idle-reclaim mitigation from step 6; daily `docker image prune` keeping the last 3 tags.
8. **External services checklist for the DuckDNS hostnames**: Atlas network access list → add the VM's reserved public IP (remove `0.0.0.0/0` if present); Stripe webhook endpoint → `https://rentspace.duckdns.org/api/v1/payments/webhook` (new signing secret into `api.env`); Stripe Connect return/refresh URLs; `FRONTEND_URL` and `CORS_ORIGINS` = `https://rentspace.duckdns.org`; SendGrid sender/link-branding (DuckDNS subdomains can't carry custom sender-domain authentication — email will come from a SendGrid-verified address, not the app's hostname); Cloudinary upload presets/allowed referrers if restricted.
9. **Cutover** from Vercel + Render: deploy staging → full phase 10 walk-through → deploy prod on the Oracle VM while Vercel/Render still serve traffic → switch DNS (already pointed at the reserved IP, so this is really "start sending users the new URL" — if a bought domain is added later, that's when DNS TTL/cutover timing matters) → update Stripe webhook → watch logs and uptime for 48 h → retire Render, Vercel, `keep-alive.yml`, and the cross-site defaults (`COOKIE_SAMESITE=none` path, Vercel preview CORS regex); switch `/health` to the readiness behaviour.

## Files Affected

- New: `compose.prod.yaml`, `docker/caddy/Caddyfile`, `docs/docker/runbooks/server-setup.md`
- After cutover: remove `.github/workflows/keep-alive.yml`, `urdu-rent-space/vercel.json`

## Results (2026-10-13)

What's been written and verified **locally, without a real server** — the
rest of this phase genuinely cannot be done or verified without your own
Oracle Cloud account and SSH access to a host that doesn't exist yet:

- `compose.prod.yaml`, `docker/caddy/Caddyfile`, and
  `docs/docker/runbooks/server-setup.md` are written, matching every bullet
  in the Steps section above.
- `docker compose -f compose.yaml -f compose.prod.yaml config` validated
  clean (no warnings) using a scratch substitute for the server-only
  `/etc/rent-space/${STACK:-prod}/api.env` path (which correctly doesn't
  exist on a dev machine). All of networks (`edge`, `app`, `data: internal
  true`), volumes (`caddy-data`, `caddy-config`), resource limits, and
  `cap_drop`/`cap_add` resolve exactly as the Steps section describes.
- The Caddyfile validated clean with `caddy validate` (via the `caddy:2-alpine`
  image's own CLI) — one formatting warning fixed with `caddy fmt --overwrite`.

**Not done, and not verifiable until you provision the server**: the VM
itself, the reserved IP, both firewall layers, DuckDNS records, Docker/
`docker rollout` installation, the `deploy` user, GHCR login, and every
acceptance criterion below that depends on them (TLS, the external port
scan, read-only/capability checks on *running* containers, the zero-
failed-requests deploy test, cookie/webhook/email behavior against real
traffic, and the week-long idle-reclamation check). `server-setup.md`
walks through all of it — once you've run it and brought the stack up,
re-run the acceptance checks below for real.

## Acceptance Criteria

- `docker compose -f compose.yaml -f compose.prod.yaml config` validates with no warnings.
- Valid TLS on both `rentspace.duckdns.org` and `rentspace-staging.duckdns.org`; HTTP redirects to HTTPS; HSTS present.
- Only `edge` publishes ports; an external port scan against the reserved IP shows only 22/80/443 (confirming both the VCN Security List and the OS firewall are correctly aligned).
- `docker inspect` confirms read-only rootfs, dropped capabilities, non-root users, and memory limits on `web` and `api`.
- A deploy run during a continuous `curl` loop against `/api/v1/categories` shows **zero** failed requests.
- Login works with `SameSite=Lax` cookies; a Stripe test payment fires the webhook and marks the payment completed; a password-reset email links to `https://rentspace.duckdns.org`.
- Rate-limit logs show real client IPs; a forged `X-Forwarded-For` header doesn't change the logged IP.
- One week after launch: Oracle's console shows the instance has not been flagged for idle reclamation (or the tenancy has been converted to PAYG as a deliberate mitigation).
