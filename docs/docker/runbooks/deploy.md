# Runbook: Deploy

## Automatic (the normal path)

Pushing to `main` or a `v*.*.*` tag triggers `release.yml` (phase 8):
build + push to GHCR → scan → auto-deploy staging → health check → **wait
for a required reviewer to approve the `production` environment** → deploy
production → health check → record the tag as `last-good-tag` → done.

Nothing manual is needed for the common case. Watch the Actions run; if
staging's health check fails, it auto-rolls-back and the production job
never starts.

## Manual deploy (same mechanism, run by hand)

Only needed if you're deploying a tag that isn't on `main`, or GitHub
Actions itself is unavailable.

```bash
ssh deploy@<host>
cd /home/deploy/rent-space
git fetch --tags

export TAG=<sha-xxxxxxx or vX.Y.Z>   # must already exist on GHCR
export STACK=prod                     # or staging

docker compose --env-file /etc/rent-space/$STACK/compose.env pull
docker rollout -f compose.yaml -f compose.prod.yaml api
docker compose --env-file /etc/rent-space/$STACK/compose.env \
  -f compose.yaml -f compose.prod.yaml up -d web edge
```

`docker rollout` starts a second `api` container, waits for it to pass its
`/health/ready` healthcheck, then drains and removes the old one — nginx's
dynamic upstream (phase 5) picks up the new container without a reload.
`web`/`edge` restart quickly and rarely change; expect ~1s of blips on
those two, zero on `api`.

## Verify

```bash
curl -fsS https://rentspace.duckdns.org/health/ready
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml ps
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml logs --tail 50 api
```

Then record the tag so a future rollback knows where to go back to:

```bash
echo "$TAG" > /etc/rent-space/$STACK/last-good-tag
```

(`release.yml` already does this automatically for the CI-driven path —
only needed here for a manual deploy.)

If anything looks wrong: `rollback.md`.
