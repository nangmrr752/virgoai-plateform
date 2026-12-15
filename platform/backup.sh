#!/bin/sh
# Run beside compose.yaml. Store backups outside the source tree.
set -eu
umask 077
: "${1:?Pass a destination directory outside the repository}"
dir=$(cd "$1" && pwd)
name="$dir/virgo-$(date -u +%Y%m%dT%H%M%SZ).dump"
tmp=$(mktemp "$dir/.virgo.XXXXXX")
trap 'rm -f "$tmp"' EXIT
docker compose exec -T db pg_dump -U postgres -Fc --exclude-table-data=public.sessions --exclude-table-data=public.challenges postgres > "$tmp"
docker compose exec -T db pg_restore --list < "$tmp" >/dev/null
ln "$tmp" "$name"
printf '%s\n' "$name"
