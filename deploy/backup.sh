#!/bin/bash
set -euo pipefail
umask 077
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
mkdir -p "$BACKUP_DIR"

LOCK="$BACKUP_DIR/.backup.lock"
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "Backup is already running" >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%d-%H%M%S)-$$"
TMP="$(mktemp "$BACKUP_DIR/.fakturagen-db-$STAMP.XXXXXX")"
trap 'rm -f "$TMP"' EXIT
TARGET="$BACKUP_DIR/fakturagen-db-$STAMP.sql.gz"
if [ -e "$TARGET" ]; then
  echo "Backup target already exists: $TARGET" >&2
  exit 1
fi

docker compose exec -T db pg_dump -U fakturagen -d fakturagen | gzip > "$TMP"
gzip -t "$TMP"
if [ "$(stat -c %s "$TMP")" -lt 100 ]; then
  echo "Backup failed: dump is unexpectedly small" >&2
  exit 1
fi
mv "$TMP" "$TARGET"
chmod 600 "$TARGET"
find "$BACKUP_DIR" -type f -name 'fakturagen-db-*.sql.gz' -mtime +"$RETENTION_DAYS" -delete
echo "Backup written to $TARGET"
