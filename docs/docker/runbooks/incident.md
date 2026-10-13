# Runbook: Incident Response

The order below is deliberate: stabilize first, understand second,
communicate throughout — not at the end.

## 1. Health

```bash
curl -fsS https://rentspace.duckdns.org/health/ready
curl -fsS https://rentspace.duckdns.org/healthz    # web/nginx
ssh deploy@<host> 'docker compose -p rent-space -f compose.yaml -f compose.prod.yaml ps'
```

What's actually down — `api`, `web`, Mongo/Atlas, or the VM itself (check
the Oracle console if SSH itself doesn't connect — could be the idle-
reclamation risk from `server-setup.md` step 9)?

## 2. Logs

```bash
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml logs --tail 200 api
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml logs --tail 200 web edge
```

Logs are structured JSON with request IDs (phase 9) — grep for the
request ID from a user report, or for `"level":50` (error) /
`"level":40` (warn) to find what's actually failing. `docker inspect
--format '{{json .State}}' <container>` shows OOM kills or restart loops
that logs alone might not make obvious.

## 3. Last deploy

```bash
ssh deploy@<host> 'cat /etc/rent-space/prod/last-good-tag'
```

Did this start right after a deploy? Check the GitHub Actions run history
for `release.yml`. If yes, this is very likely the fastest path to
resolution — skip straight to step 4.

## 4. Rollback

If a recent deploy is the likely cause (or even just a plausible one and
you're not sure): `rollback.md`, now, before spending more time digging.
Stabilizing the user-facing symptom is almost always higher priority than
root-causing while it's still actively broken.

If it's not deploy-related (e.g. Atlas itself is down, the VM was
reclaimed, a third-party API like Stripe/Cloudinary/SendGrid is down):
rollback won't help — focus on step 5 instead.

## 5. Communicate

- If you have any user-facing status channel, post that you're aware and
  working on it, even before you know the cause.
- Once resolved, post the resolution and, if relevant, what data (if any)
  was affected — see `restore.md` for what to say if a database restore
  was involved.
- Internally: note the timeline (detected at, mitigated at, resolved at)
  somewhere durable.

## 6. After

- Write down the root cause once you have one, even briefly.
- If a rollback was needed, the forward-fix needs its own PR with the
  actual bug fixed and tested — redeploying the same broken tag again
  without a fix will just reproduce the incident.
- If a migration was involved, re-check `one-off-commands.md`'s migration
  rules — most migration-caused incidents trace back to one of the three
  rules there being skipped.
- If the uptime monitor (phase 9) didn't alert, or alerted later than it
  should have, fix the monitor before closing this out — a monitoring gap
  found during an incident is itself worth treating as a small incident.
