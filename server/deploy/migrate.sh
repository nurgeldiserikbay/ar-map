#!/usr/bin/env bash
set -euo pipefail
# Use standard libpq environment or PGSERVICE/PGPASSFILE. No secrets in argv.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../db" && pwd)"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
chmod 600 "$tmp"
managed="${AR_MAP_MANAGED_PG16:-NO}"
[[ "$managed" =~ ^(YES|NO)$ ]] || exit 1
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
 # PostgreSQL 16 non-superuser CREATEROLE receives ADMIN but not SET or
 # INHERIT on newly created roles. Adapt only the historical owner transfer.
 # Keep the tracked migration bytes/checksum unchanged; this explicit mode
 # adds deployment-specific grants in the same transaction as migration 007.
 if [[ "$managed" == YES && "$name" == 007_privileges.sql ]]; then
  owner_line='CREATE ROLE ar_map_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;'
  [[ "$(grep -Fxc "$owner_line" "$f")" == 1 ]] || exit 1
  cat >>"$tmp" <<'SQL'
DO $$
BEGIN
 IF current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
 OR NOT EXISTS(SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname=current_database() AND r.rolname=current_user)
 THEN RAISE EXCEPTION 'managed migration requires PostgreSQL 16 non-superuser database owner'; END IF;
END $$;
SQL
  while IFS= read -r line; do
   printf '%s\n' "$line" >>"$tmp"
   if [[ "$line" == "$owner_line" ]]; then
    cat >>"$tmp" <<'SQL'
GRANT ar_map_owner TO CURRENT_USER WITH SET TRUE;
GRANT ar_map_owner TO CURRENT_USER WITH INHERIT TRUE;
SELECT format('GRANT CREATE ON DATABASE %I TO ar_map_owner',current_database()) \gexec
SQL
   fi
  done < <(sed '1d;$d' "$f")
  cat >>"$tmp" <<'SQL'
SELECT format('REVOKE CREATE ON DATABASE %I FROM ar_map_owner',current_database()) \gexec
DO $$
BEGIN
 IF has_database_privilege('ar_map_owner',current_database(),'CREATE') THEN
  RAISE EXCEPTION 'unexpected owner database CREATE privilege';
 END IF;
END $$;
SQL
 else
  sed '1d;$d' "$f" >>"$tmp"
 fi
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
