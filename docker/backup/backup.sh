#!/bin/bash
# Weekly encrypted off-site Mongo backup (docs/docker/09-operations.md,
# step 3). Runs as rent-space-backup.service (systemd). Every tool used
# (mongodump, age, rclone) runs in a one-off container — nothing extra is
# installed on the host beyond Docker itself.
#
# Required env (from /etc/rent-space/backup.env, mode 600 — see
# docs/docker/runbooks/server-setup.md):
#   MONGODB_URI        - the Atlas (or self-hosted) connection string to dump
#   AGE_PUBLIC_KEY      - age recipient public key; the matching private key
#                         lives OFFLINE, only used during a restore drill
#   RCLONE_REMOTE       - e.g. "b2:rent-space-backups" (bucket-level
#                         lifecycle rules handle retention — 4 weekly +
#                         6 monthly — rather than scripted deletion here)
# Also needs /etc/rent-space/rclone.conf (the rclone remote's own
# credentials), mounted read-only into the rclone step below.
set -euo pipefail

: "${MONGODB_URI:?MONGODB_URI is required}"
: "${AGE_PUBLIC_KEY:?AGE_PUBLIC_KEY is required}"
: "${RCLONE_REMOTE:?RCLONE_REMOTE is required}"

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
WORKDIR=$(mktemp -d)
trap 'rm -rf "$WORKDIR"' EXIT

echo "[backup] dumping..."
docker run --rm \
  -v "$WORKDIR:/backup" \
  mongo:7 \
  mongodump --uri="$MONGODB_URI" --archive=/backup/dump.gz --gzip

echo "[backup] encrypting..."
docker run --rm \
  -v "$WORKDIR:/backup" \
  alpine:3.20 \
  sh -c "apk add --no-cache age >/dev/null && age -r '$AGE_PUBLIC_KEY' -o /backup/dump.gz.age /backup/dump.gz"

echo "[backup] uploading..."
docker run --rm \
  -v "$WORKDIR:/backup" \
  -v /etc/rent-space/rclone.conf:/config/rclone/rclone.conf:ro \
  rclone/rclone \
  copyto "/backup/dump.gz.age" "${RCLONE_REMOTE}/rent-space-${STAMP}.gz.age"

echo "[backup] done: rent-space-${STAMP}.gz.age"
