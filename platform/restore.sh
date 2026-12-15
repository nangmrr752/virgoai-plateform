#!/bin/sh
# Restore a Virgo custom-format dump into a newly created, empty PostgreSQL database.
set -eu
umask 077

: "${1:?Usage: RESTORE_DATABASE_URL=... CONFIRM_EMPTY_DATABASE=YES ./restore.sh backup.dump}"
: "${RESTORE_DATABASE_URL:?Set RESTORE_DATABASE_URL to an isolated, empty target database}"
: "${CONFIRM_EMPTY_DATABASE:?Set CONFIRM_EMPTY_DATABASE=YES after verifying the target database is empty}"

backup=$1
[ "$CONFIRM_EMPTY_DATABASE" = "YES" ] || {
  echo "Refusing restore: CONFIRM_EMPTY_DATABASE must be YES." >&2
  exit 2
}
[ -f "$backup" ] || {
  echo "Backup file not found: $backup" >&2
  exit 2
}

pg_restore --list "$backup" >/dev/null
pg_restore \
  --single-transaction \
  --exit-on-error \
  --no-owner \
  --no-acl \
  --dbname="$RESTORE_DATABASE_URL" \
  "$backup"
echo "Restore completed. Validate data and permissions before directing traffic to this database."
