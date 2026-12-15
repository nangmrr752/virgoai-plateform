#!/bin/sh
# Run beside compose.yaml. Store backups outside the source tree.
set -eu
umask 077
: "${1:?Pass a destination directory outside the repository}"
dir=$(cd "$1" && pwd)
name="$dir/virgo-$(date -u +%Y%m%dT%H%M%SZ).dump"
tmp=$(mktemp "$dir/.virgo.XXXXXX")
trap 'rm -f "$tmp"' EXIT
docker compose exec -T db sh -ec 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-acl --exclude-table-data=public.sessions --exclude-table-data=public.challenges' > "$tmp"
docker compose exec -T db pg_restore --list < "$tmp" >/dev/null
ln "$tmp" "$name"
printf '%s\n' "$name"
