# Runbook: Server Setup (Oracle Cloud Always Free)

One-time provisioning of the production/staging host. **Every step below
requires your own Oracle Cloud console/CLI access and SSH access to the
box — none of this can be automated from the repo**, which is why it's a
runbook and not a script. Follow it once per server (and again if Oracle
ever reclaims the instance — see step 8).

## 1. Create the VM

In the Oracle Cloud console (Compute → Instances → Create Instance):

- Shape: `VM.Standard.A1.Flex`, **2 OCPU / 12 GB RAM** — the whole Always
  Free ARM pool. One instance keeps this simple; staging runs as a second
  Compose project on the same box (step 7), not a second VM.
- Image: Ubuntu 24.04 (arm64) — or Oracle Linux 9 (arm64) if you prefer;
  this runbook assumes Ubuntu.
- Boot volume: default is fine, within the free 200 GB block-storage
  allowance.
- Add your SSH public key during creation (console-generated keypairs are
  also fine — download the private key immediately, Oracle won't show it
  again).

## 2. Allocate a reserved (static) public IPv4

Networking → IP Management → Reserved Public IPs → Create Reserved Public
IP, then attach it to the instance's VNIC. This is free (one per Always
Free tenancy) and means DuckDNS never needs a dynamic-DNS updater — the IP
never changes.

## 3. Open both firewall layers for 22/80/443

Oracle has two independent firewalls; missing either one is the most
common setup mistake here.

**a. VCN Security List (or a Network Security Group)** — Networking →
Virtual Cloud Networks → your VCN → Security Lists → default security
list → Add Ingress Rules:

| Source CIDR | Protocol | Port |
|---|---|---|
| 0.0.0.0/0 | TCP | 22 |
| 0.0.0.0/0 | TCP | 80 |
| 0.0.0.0/0 | TCP | 443 |
| 0.0.0.0/0 | UDP | 443 |

**b. The instance's own OS firewall** — Ubuntu images on Oracle ship with
`iptables` rules via `netfilter-persistent` that block inbound by default,
*separately* from the rule above. SSH in (console connection if SSH
itself is still blocked) and run:

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
sudo ufw status verbose
```

Remember later: **Docker-published ports bypass `ufw`** (Docker manipulates
`iptables` directly). That's exactly why `compose.prod.yaml` only lets
`edge` (Caddy) publish ports — `api` and `web` are reachable only on the
internal Docker networks, so there's nothing else for `ufw` to need to
block.

## 4. DNS (DuckDNS)

At [duckdns.org](https://www.duckdns.org), point two subdomains at the
reserved IP from step 2 (plain A records, one-time — no updater needed
since the IP is static):

- `rentspace.duckdns.org` → production
- `rentspace-staging.duckdns.org` → staging

## 5. Install Docker Engine + Compose plugin + `docker rollout`

SSH in as the default user (e.g. `ubuntu`) and run:

```bash
# Docker Engine + Compose plugin (official convenience script)
curl -fsSL https://get.docker.com | sudo sh

# docker rollout — zero-downtime single-container redeploys (phase 7's
# deploy mechanism)
sudo curl -fsSL \
  https://raw.githubusercontent.com/Wowu/docker-rollout/master/docker-rollout \
  -o /usr/local/lib/docker/cli-plugins/docker-rollout
sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-rollout
docker rollout --help   # confirms the plugin is picked up
```

## 6. Create a non-root `deploy` user

```bash
sudo adduser --disabled-password --gecos "" deploy
sudo usermod -aG docker deploy

# Copy your SSH public key to the new user (same key as step 1, or a
# dedicated deploy-only key — recommended for the CI deploy secret, phase 8)
sudo mkdir -p /home/deploy/.ssh
sudo cp ~/.ssh/authorized_keys /home/deploy/.ssh/
sudo chown -R deploy:deploy /home/deploy/.ssh
sudo chmod 700 /home/deploy/.ssh
sudo chmod 600 /home/deploy/.ssh/authorized_keys
```

Then harden SSH (`/etc/ssh/sshd_config`): `PasswordAuthentication no`,
`PermitRootLogin no`, restart `sshd`. From now on, all deploy actions
(including CI, phase 8) SSH in as `deploy`, never as `ubuntu` or `root`.

## 7. Clone the repo and lay out the env files

```bash
sudo -u deploy -i
git clone https://github.com/hamza112-A/rent-space.git /home/deploy/rent-space
cd /home/deploy/rent-space

sudo mkdir -p /etc/rent-space/prod /etc/rent-space/staging
sudo chown deploy:deploy /etc/rent-space/prod /etc/rent-space/staging
chmod 700 /etc/rent-space/prod /etc/rent-space/staging
```

Create `/etc/rent-space/prod/api.env` (and the `staging` equivalent with
test-mode Stripe keys and a separate Atlas database) by hand, following
`urdu-rent-space-backend/.env.example` for the full variable list — every
required-in-production variable from `src/config/env.js` must be set, or
the API will exit immediately on boot (phase 2's validation is intentional
here: a missing secret fails loudly at startup, not as a confusing runtime
500). Then:

```bash
chmod 600 /etc/rent-space/prod/api.env /etc/rent-space/staging/api.env
```

Also create `/etc/rent-space/prod/compose.env` and
`/etc/rent-space/staging/compose.env` (compose-level vars: `PROD_HOSTNAME`,
`APP_STRIPE_PUBLISHABLE_KEY`, `STACK`) — see
`docs/docker/07-compose-production.md` step 5 for the staging project
invocation that reads these.

## 8. `docker login` with a read-only GHCR token

Create a classic GitHub PAT scoped to `read:packages` only (never a token
with `write:packages` on the server — that belongs in CI's secrets, not
here):

```bash
echo "<token>" | docker login ghcr.io -u <your-github-username> --password-stdin
```

## 9. Oracle idle-instance reclamation mitigation

Oracle may reclaim an Always Free instance if, over a rolling 7-day
window, CPU, network, and memory utilization are *all* under 20% — a
real risk for a low-traffic marketplace. In order of preference:

1. Let it ride first: phase 9's systemd timers and external uptime checks
   already generate periodic real activity. Watch the instance's metrics
   in the Oracle console for a week before doing anything else.
2. If utilization is still flatlining, add a lightweight synthetic-traffic
   cron that curls a couple of real endpoints every few minutes.
3. If reclamation happens anyway, convert the tenancy to Pay-As-You-Go
   (stays $0 while under Always Free limits — your card is already
   verified) to disable reclamation entirely. This is Oracle's documented,
   supported fix.
4. Either way, the phase 9 uptime monitor alerts immediately if the VM
   disappears, and this runbook (plus Atlas + GHCR images) is everything
   needed to recreate it from scratch — a reclamation is a recoverable
   incident, not data loss.

## 10. Daily housekeeping

```bash
# Keep the last 3 tags of each image, prune the rest (cron/systemd timer —
# see docs/docker/09-operations.md)
docker image prune -af --filter "until=72h"
```

Also enable unattended security upgrades for the OS itself:

```bash
sudo apt install -y unattended-upgrades
sudo dpkg-reconfigure --priority=low unattended-upgrades
```

## Done — what you should have now

- A running Ubuntu 24.04 arm64 VM with a static public IP, both firewall
  layers open for 22/80/443, and nothing else reachable.
- `rentspace.duckdns.org` and `rentspace-staging.duckdns.org` resolving to
  it.
- Docker Engine, the Compose plugin, and `docker rollout` installed.
- A `deploy` user (SSH key-only, in the `docker` group) that CI (phase 8)
  and you both use for every deploy action.
- `/etc/rent-space/{prod,staging}/{api.env,compose.env}`, each mode `600`.
- `docker login ghcr.io` done with a read-only token.

Next: `docker compose -f compose.yaml -f compose.prod.yaml up -d` (prod) and
the equivalent `-p rent-space-staging` invocation (staging) — see
`docs/docker/07-compose-production.md`.
