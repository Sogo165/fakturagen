#!/bin/bash
set -euo pipefail
umask 077
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
TMP="$BACKUP_DIR/.fakturagen-db-$STAMP.sql.gz.tmp"
trap 'rm -f "$TMP"' EXIT

docker compose exec -T db pg_dump -U fakturagen -d fakturagen | gzip > "$TMP"
gzip -t "$TMP"
if [ "$(stat -c %s "$TMP")" -lt 100 ]; then
  echo "Backup failed: dump is unexpectedly small" >&2
  exit 1
fi
mv "$TMP" "$BACKUP_DIR/fakturagen-db-$STAMP.sql.gz"
chmod 600 "$BACKUP_DIR/fakturagen-db-$STAMP.sql.gz"
find "$BACKUP_DIR" -type f -name 'fakturagen-db-*.sql.gz' -mtime +"$RETENTION_DAYS" -delete
echo "Backup written to $BACKUP_DIR/fakturagen-db-$STAMP.sql.gz"
