#!/usr/bin/env bash
set -euo pipefail
# Match PostgreSQL 16 server; newer pg_restore emits incompatible SET commands.
[[ "$(pg_restore --version)" =~ ^pg_restore\ \(PostgreSQL\)\ 16\. ]] || { echo 'PostgreSQL 16 client tools required' >&2; exit 1; }
# Do not run on the active database. Target is a fresh, isolated DB with
# required cluster roles pre-provisioned and no runtime network access.
[[ $# == 1 && "$1" == /* && "${AR_MAP_RESTORE_ISOLATED:-}" == YES ]] || { echo 'Isolated restore target and absolute backup directory required' >&2; exit 1; }
dir="$1"
[[ -f "$dir/database.dump" && -f "$dir/SHA256SUMS" && ! -L "$dir/database.dump" && ! -L "$dir/SHA256SUMS" ]] || exit 1
# Compare only the expected archive, not arbitrary paths from the checksum file.
expected="$(cat "$dir/SHA256SUMS")"
actual="$(cd "$dir"; sha256sum database.dump)"
[[ "$expected" == "$actual" ]] || { echo 'Archive checksum mismatch' >&2; exit 1; }
[[ "$(psql -X -At -v ON_ERROR_STOP=1 -c "SELECT to_regnamespace('ar_map') IS NULL AND to_regnamespace('ar_map_deploy') IS NULL")" == t ]] || { echo 'Target already contains AR Map' >&2; exit 1; }
pg_restore --exit-on-error --single-transaction --dbname="${PGDATABASE:?Set isolated target PGDATABASE}" < "$dir/database.dump"
# Network isolation MUST remain in effect during restore and all reconciliation.
psql -X -v ON_ERROR_STOP=1 -c 'SELECT ar_map.recovery_enter()'
echo 'Restore quarantined; replay current independent denial ledger and review policy before release'
