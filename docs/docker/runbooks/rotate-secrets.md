# Runbook: Rotate Secrets

General pattern for all of these: generate the new secret → update
`/etc/rent-space/{prod,staging}/api.env` (mode 600, owned by `deploy`) →
`docker rollout` to pick it up → confirm the old one is actually revoked
at the provider → done.

## JWT secrets (`JWT_SECRET`, `JWT_REFRESH_SECRET`)

**This invalidates every existing session** — everyone gets logged out and
has to log back in. Rotate during a low-traffic window, and tell users in
advance if you have a channel to do so.

```bash
# Generate two new, distinct 32+ char secrets
openssl rand -hex 32   # JWT_SECRET
openssl rand -hex 32   # JWT_REFRESH_SECRET (must differ from the above —
                        # src/config/env.js rejects them being equal)
```

Update both in `api.env`, then `docker rollout -f compose.yaml -f
compose.prod.yaml api`. There's no way to do this one without the
mass-logout — don't bother trying to stagger it.

## Stripe keys (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`)

Can rotate without downtime:

1. Generate a new secret key in the Stripe dashboard (don't delete the old
   one yet).
2. Update `STRIPE_SECRET_KEY` in `api.env`, `docker rollout`.
3. Confirm a test payment works with the new key.
4. Delete the old key in the Stripe dashboard.
5. For `STRIPE_WEBHOOK_SECRET`: add a second webhook endpoint pointing at
   the same URL in the Stripe dashboard to get a new signing secret,
   update `api.env` + rollout, confirm a test event verifies, then delete
   the old webhook endpoint.

## SendGrid / Cloudinary / Twilio keys

Same shape: generate the new key at the provider → update `api.env` →
`docker rollout` → confirm it works (send a test email / upload a test
image / send a test SMS) → revoke the old key at the provider.

## MongoDB Atlas password

**Never edit the existing database user's password in place** while the
old `MONGODB_URI` might still be cached or in flight somewhere (a
just-deployed container, a half-finished rollout). Instead:

1. Create a **new** database user in Atlas with the same role scope as the
   existing one.
2. Update `MONGODB_URI` in `api.env` with the new user's credentials,
   `docker rollout`.
3. Confirm `/health/ready` shows `mongo: OK` and a real request that hits
   the database succeeds.
4. Delete the old database user in Atlas.

## After any rotation

- Update `/etc/rent-space/{prod,staging}/api.env` on **both** stacks if
  the secret is shared (it usually isn't — staging should already be
  using separate Stripe test keys and a separate Atlas database/user from
  prod, per `docs/docker/07-compose-production.md` step 5).
- If the rotated secret is also used as a GitHub Actions secret (none of
  the ones above are, currently — `release.yml` only holds SSH
  credentials, not app secrets), update it there too.
