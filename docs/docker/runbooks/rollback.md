# Runbook: Rollback

Target: restore the previous working version in under 5 minutes, by
someone who didn't write the code that broke.

## 1. Find the last-good tag

```bash
ssh deploy@<host>
cat /etc/rent-space/${STACK:-prod}/last-good-tag
```

If that file is missing or you don't trust it, check the GHCR package page
or `git log` on `main` for the previous release's short SHA (tags are
`sha-<short>`).

## 2. Roll back

```bash
cd /home/deploy/rent-space
export TAG=<the-previous-sha-tag>
export STACK=prod   # or staging

docker rollout -f compose.yaml -f compose.prod.yaml api
```

This is the exact same zero-downtime mechanism as a forward deploy — it
doesn't know or care that `$TAG` is older than what's currently running.
Only `api` usually needs this; `web`/`edge` change far less often. If a
`web` rollback is also needed:

```bash
docker compose --env-file /etc/rent-space/$STACK/compose.env \
  -f compose.yaml -f compose.prod.yaml up -d web
```

## 3. Verify

```bash
curl -fsS https://rentspace.duckdns.org/health/ready
```

Watch logs for a minute or two to confirm the error that triggered the
rollback is actually gone:

```bash
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml logs -f --tail 100 api
```

## 4. If the rollback itself fails

Means something more fundamental is wrong (database schema mismatch,
Atlas unreachable, the VM itself in trouble). Go to `incident.md`.

## 5. Record it

```bash
echo "<the-previous-sha-tag>" > /etc/rent-space/${STACK:-prod}/last-good-tag
```

And write down *why* in the incident/PR — a rollback without a root cause
just means the same break happens again on the next deploy.
