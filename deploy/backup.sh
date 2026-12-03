#!/bin/sh
set -eu
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
docker compose exec -T db pg_dump -U fakturagen -d fakturagen | gzip > "$BACKUP_DIR/fakturagen-db-$STAMP.sql.gz"
find "$BACKUP_DIR" -type f -name 'fakturagen-db-*.sql.gz' -mtime +"$RETENTION_DAYS" -delete
echo "Backup written to $BACKUP_DIR/fakturagen-db-$STAMP.sql.gz"
