#!/usr/bin/env bash
set -euo pipefail
# Use standard libpq environment or PGSERVICE/PGPASSFILE. No secrets in argv.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../db" && pwd)"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
chmod 600 "$tmp"
cat >"$tmp" <<'SQL'
\set ON_ERROR_STOP on
SELECT pg_advisory_lock(17381954, 218);
BEGIN;
CREATE SCHEMA IF NOT EXISTS ar_map_deploy;
REVOKE ALL ON SCHEMA ar_map_deploy FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ar_map_deploy.migrations (
 version text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE ar_map_deploy.migrations FROM PUBLIC;
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM ar_map_deploy.migrations) AND to_regnamespace('ar_map') IS NOT NULL THEN
  RAISE EXCEPTION 'existing untracked schema: audited adoption required';
 END IF;
END $$;
COMMIT;
SQL
shopt -s nullglob
files=("$root"/[0-9][0-9][0-9]_*.sql)
if (( ${#files[@]} == 0 )); then echo 'No migrations' >&2; exit 1; fi
# Reject missing/renamed migrations (including a deployment downgrade).
# Validate every known checksum before applying any new migration.
names=()
for f in "${files[@]}"; do
 name="${f##*/}"
 [[ "$name" =~ ^[0-9]{3}_[a-z0-9_]+\.sql$ ]] || exit 1
 names+=("'$name'")
 hash="$(sha256sum "$f" | cut -d' ' -f1)"
 printf "SELECT NOT EXISTS(SELECT 1 FROM ar_map_deploy.migrations WHERE version='%s' AND sha256<>'%s') AS unchanged \\\\gset\n" "$name" "$hash" >>"$tmp"
 cat >>"$tmp" <<'SQL'
\if :unchanged
\else
 SELECT 1/0 AS changed_migration_checksum;
\endif
SQL
done
known="$(IFS=,; echo "${names[*]}")"
cat >>"$tmp" <<SQL
SELECT NOT EXISTS(SELECT 1 FROM ar_map_deploy.migrations WHERE version NOT IN ($known)) AS known_versions \gset
\if :known_versions
\else
 SELECT 1/0 AS missing_migration;
\endif
SQL
expected=1
for f in "${files[@]}"; do
 name="${f##*/}"
 if [[ ! "$name" =~ ^[0-9]{3}_[a-z0-9_]+\.sql$ ]] || (( 10#${name:0:3} != expected )); then echo "Invalid migration order" >&2; exit 1; fi
 ((expected+=1))
 hash="$(sha256sum "$f" | cut -d' ' -f1)"
 # Existing migrations have exactly one outer BEGIN/COMMIT. Keep migration
 # and ledger entry in a single transaction, including RESET ROLE at the end.
 [[ "$(head -n1 "$f")" == 'BEGIN;' && "$(tail -n1 "$f")" == 'COMMIT;' ]] || { echo "Invalid migration wrapper: $name" >&2; exit 1; }
 cat >>"$tmp" <<SQL
SELECT EXISTS(SELECT 1 FROM ar_map_deploy.migrations WHERE version='$name') AS applied,
 NOT EXISTS(SELECT 1 FROM ar_map_deploy.migrations WHERE version='$name' AND sha256<>'$hash') AS unchanged \gset
\if :unchanged
\else
 SELECT 1/0 AS changed_migration_checksum;
\endif
\if :applied
\else
 BEGIN;
SQL
 sed '1d;$d' "$f" >>"$tmp"
 cat >>"$tmp" <<SQL
 RESET ROLE;
 INSERT INTO ar_map_deploy.migrations(version,sha256) VALUES('$name','$hash');
 COMMIT;
\endif
SQL
done
cat >>"$tmp" <<'SQL'
SELECT pg_advisory_unlock(17381954,218);
SQL
psql -X -v ON_ERROR_STOP=1 -f "$tmp"
