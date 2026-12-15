#!/bin/sh
# Restore a Compose dump into a temporary database, verify the migration ledger, then remove it.
set -eu
: "${1:?Pass a backup archive to verify}"
archive=$1
[ -f "$archive" ] || { echo "Backup file not found: $archive" >&2; exit 2; }
db_user=$(docker compose exec -T db sh -ec 'printf "%s" "$POSTGRES_USER" | tr -d "\r"')
restore_db="virgo_restore_check_$(date -u +%s)_$$"
created=0
cleanup() {
  if [ "$created" -eq 1 ]; then
    docker compose exec -T db dropdb -U "$db_user" --if-exists "$restore_db" >/dev/null
  fi
}
trap cleanup EXIT INT TERM

docker compose exec -T db createdb -U "$db_user" "$restore_db"
created=1
docker compose exec -T db pg_restore -U "$db_user" --exit-on-error --no-owner --dbname="$restore_db" < "$archive"
migration_count=$(docker compose exec -T db psql -U "$db_user" -d "$restore_db" -Atc 'select count(*) from virgo_schema_migrations' | tr -d '\r')
[ "$migration_count" -ge 1 ] || {
  echo "Restore did not contain the Virgo schema migration ledger." >&2
  exit 1
}
printf 'Restore verified in temporary database %s (%s schema migration(s)).\n' "$restore_db" "$migration_count"
