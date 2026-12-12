#!/usr/bin/env bash
set -euo pipefail
# Match PostgreSQL 16 server; newer pg_restore emits incompatible SET commands.
[[ "$(pg_dump --version)" =~ ^pg_dump\ \(PostgreSQL\)\ 16\. ]] || { echo 'PostgreSQL 16 client tools required' >&2; exit 1; }
umask 077
# Destination must be on an encrypted, access-controlled volume; no upload.
# pg_dump uses libpq credentials (PGSERVICE/PGPASSFILE), never argv secrets.
[[ $# == 1 && "$1" == /* ]] || { echo 'Absolute new backup directory required' >&2; exit 1; }
dir="$1"
mkdir -m 700 -- "$dir"
trap 'echo "Backup incomplete; do not restore" >&2' ERR
pg_dump --format=custom --schema=ar_map --schema=ar_map_deploy --file="$dir/database.dump"
(cd "$dir"; sha256sum database.dump > SHA256SUMS)
chmod 600 "$dir/database.dump" "$dir/SHA256SUMS"
printf 'Backup created (verify encrypted retention and independent denial ledger)\n'
