# Runbook: Restore (and the quarterly drill)

## Restore drill (do this quarterly, not just when something's actually broken)

The point of a drill is to prove the backup is real and the procedure
works *before* you need it under pressure. Record how long each step
takes — that becomes your RTO (recovery time objective).

1. **Get the latest backup.**
   ```bash
   rclone --config /etc/rent-space/rclone.conf lsf b2:rent-space-backups | sort | tail -1
   rclone --config /etc/rent-space/rclone.conf copy \
     "b2:rent-space-backups/<latest>.gz.age" .
   ```
2. **Decrypt it** (needs the `age` *private* key — kept offline, never on
   the server; see `rotate-secrets.md` for where it lives):
   ```bash
   age -d -i /path/to/offline/age-private-key.txt -o dump.gz "<latest>.gz.age"
   ```
3. **Restore into a scratch database** — never directly into prod or even
   staging's live database:
   ```bash
   docker run --rm -v "$(pwd):/backup" mongo:7 \
     mongorestore --uri="mongodb+srv://.../rent-space-restore-drill?retryWrites=true" \
     --archive=/backup/dump.gz --gzip --drop
   ```
4. **Point a disposable API instance at it** (reuse the `staging`
   compose.env but override `MONGODB_URI` to the scratch database) and
   verify: can you log in as a seeded user, see listings, see bookings?
   Spot-check a few collections' document counts against what you'd
   expect.
5. **Record**: how long steps 1-4 took (RTO), and how old the restored
   backup was relative to "now" (RPO — should be ≤ 7 days given the
   weekly backup schedule, phase 9). Write both numbers down somewhere
   durable (this file's own history, or a tracked doc) so a slow trend is
   visible over time.
6. **Clean up** the scratch database and any disposable containers.

## Real restore (an actual incident)

Same steps 1-3 above, except:

- Decrypt and restore directly against the target you're recovering
  (a fresh Atlas cluster, or the existing one if only some collections
  are corrupted — in which case `mongorestore` without `--drop` and with
  `--nsInclude` to restore specific collections only).
- Before pointing production traffic at the restored database, follow
  `incident.md`'s communication steps — a restore implies some data loss
  between the backup and the incident, which affected users should be
  told about honestly.
- Update `FRONTEND_URL`/`MONGODB_URI`/Atlas IP allowlist as needed if
  you're restoring onto a *new* cluster rather than the existing one.
- After the restore, run the quarterly-drill verification steps (4 above)
  before declaring it resolved.

## Host-level restore (Oracle VM reclaimed or destroyed)

Not a data-restore problem — rebuild from scratch:

1. Follow `server-setup.md` on a new VM (same reserved IP, so DNS doesn't
   need to change).
2. Recreate `/etc/rent-space/{prod,staging}/*.env` from your password
   manager / secrets backup (these are *not* in the Mongo backup — they
   were never stored anywhere except the server and wherever you keep
   secrets outside it).
3. `docker compose pull && up -d` with the `last-good-tag` from before the
   loss (check if you have a record of it outside the dead server — e.g.
   in the GitHub Actions run history for the last successful deploy).
4. Atlas data is untouched (it's not on this VM) — no restore needed
   unless Atlas itself also had an issue, in which case follow "Real
   restore" above too.
