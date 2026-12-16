#!/bin/sh
set -eu
umask 077
: "${S3_BUCKET:?}" "${S3_ENDPOINT:?}" "${AGE_RECIPIENT:?}" "${1:?}"
case "$S3_ENDPOINT" in https://*) ;; *) echo "HTTPS required" >&2; exit 1;; esac
name=$(basename "$1")
encrypted=$(mktemp "$(dirname "$1")/.encrypted.XXXXXXXX")
trap 'rm -f "$encrypted"' EXIT
age -r "$AGE_RECIPIENT" < "$1" > "$encrypted"
key="${S3_PREFIX:+${S3_PREFIX%/}/}$name.age"
aws --endpoint-url "$S3_ENDPOINT" s3 cp "$encrypted" "s3://$S3_BUCKET/$key" --only-show-errors
size=$(aws --endpoint-url "$S3_ENDPOINT" s3api head-object --bucket "$S3_BUCKET" --key "$key" --query ContentLength --output text)
[ "$size" -eq "$(stat -c %s "$encrypted")" ] || { echo "Remote size mismatch" >&2; exit 1; }
echo "Encrypted upload verified ($size bytes)"
