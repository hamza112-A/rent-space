# Runbook: One-Off Commands & Migrations

Every one-off script runs as a throwaway container from the already-deployed
`api` image — never installed or run directly on the host, and never given
the Docker socket.

```bash
cd /home/deploy/rent-space
export STACK=prod   # or staging

# General form
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml \
  run --rm --no-deps api node <script> [args...]
```

## Admin / account scripts

```bash
# Promote a user to super-admin
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml \
  run --rm --no-deps api node scripts/makeSuperAdmin.js <email>

# Reset a password (clear your shell history afterwards — the password is
# visible in the command and in systemd/journald's record of it)
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml \
  run --rm --no-deps api node scripts/resetPassword.js <email> <newPassword>

# Interactive version (doesn't put the password in shell history)
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml \
  run --rm --no-deps -it api node scripts/resetPasswordInteractive.js

# Seed categories + the super-admin account from env (see
# urdu-rent-space-backend/.env.example: SEED_ADMIN_PASSWORD etc.)
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml \
  run --rm --no-deps api npm run seed
```

## Migrations

```bash
docker compose -p rent-space -f compose.yaml -f compose.prod.yaml \
  run --rm --no-deps api npm run migrate:role-profiles

docker compose -p rent-space -f compose.yaml -f compose.prod.yaml \
  run --rm --no-deps api npm run backfill:listing-pricing

docker compose -p rent-space -f compose.yaml -f compose.prod.yaml \
  run --rm --no-deps api npm run activate:pending-listings
```

**Migration rules** (non-negotiable — breaking these turns a routine deploy
into an incident):

1. **Backward-compatible with the previous release.** A migration must
   never require the *new* code to run — the API running the *old* image
   has to keep working against the migrated data until the rollout
   finishes. This is the standard expand → migrate → contract pattern:
   add the new field/shape (expand) in one release, migrate + deploy the
   release that uses it, remove the old field/shape (contract) only in a
   later release once nothing reads it anymore.
2. **Run before the API rollout**, as a step in `release.yml` (phase 8)
   when a release's notes call for one — never after, and never
   concurrently with `docker rollout` swapping containers.
3. **Idempotent.** Re-running a migration that already completed must be a
   no-op, not an error and not a double-write. Every migration script
   under `src/scripts/` should check "has this record already been
   migrated?" before writing.

If a migration doesn't cleanly fit this pattern, it needs a design review
before it runs anywhere near production — see `incident.md` for what
happens if one doesn't.
