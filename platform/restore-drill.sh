#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
: "${S3_BUCKET:?}" "${S3_ENDPOINT:?}" "${AGE_IDENTITY:?}" "${PGHOST:?}" "${PGUSER:?}"
case "$S3_ENDPOINT" in https://*) ;; *) echo "HTTPS required" >&2; exit 1;; esac
start=$(date +%s)
work=$(mktemp -d)
db="drill_$(node -p 'crypto.randomUUID().replaceAll("-", "")')"
created=no
finish() {
  status=$?
  trap - EXIT
  if [ "$created" = yes ]; then
    dropdb --maintenance-db=postgres "$db" || status=1
  fi
  rm -rf "$work"
  echo "Restore drill exit=$status duration=$(($(date +%s)-start))s"
  exit "$status"
}
trap finish EXIT
trap 'exit 1' INT TERM
prefix="${S3_PREFIX:+${S3_PREFIX%/}/}virgo-"
key=$(aws --endpoint-url "$S3_ENDPOINT" s3api list-objects-v2 --bucket "$S3_BUCKET" --prefix "$prefix" \
  --query "sort_by(Contents[?ends_with(Key, '.dump.age')], &LastModified)[-1].Key" --output json |
  node -e 'const key=JSON.parse(require("fs").readFileSync(0,"utf8")); if(!key)process.exit(1); process.stdout.write(key)')
aws --endpoint-url "$S3_ENDPOINT" s3 cp "s3://$S3_BUCKET/$key" "$work/archive.age" --only-show-errors
age -d -i "$AGE_IDENTITY" < "$work/archive.age" > "$work/archive.dump"
createdb --maintenance-db=postgres -T template0 "$db"
created=yes
export PGDATABASE="$db"
pg_restore --exit-on-error --no-owner --no-acl -d "$db" "$work/archive.dump"
node drill-check.mjs
