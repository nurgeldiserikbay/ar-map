#!/usr/bin/env bash
set -euo pipefail
# Only a fresh GitHub-hosted disposable PostgreSQL service.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
for name in ${!PG@}; do unset "$name"; done
export PGHOST=127.0.0.1 PGPORT=5432 PGDATABASE=armap_probe PGUSER=probe_bootstrap PGPASSWORD=ci-probe-bootstrap-only
psql -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE armap_admin LOGIN NOSUPERUSER CREATEROLE CREATEDB NOREPLICATION BYPASSRLS PASSWORD 'ci-probe-admin-only';
ALTER DATABASE armap_probe OWNER TO armap_admin;
SQL
export PGUSER=armap_admin PGPASSWORD=ci-probe-admin-only
[[ "$(psql -X -Atc "SELECT NOT rolsuper AND rolcreaterole AND rolcreatedb AND rolbypassrls FROM pg_roles WHERE rolname=current_user")" == t ]]
# First reproduce the original failure, then resume with explicit managed mode.
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
if AR_MAP_MANAGED_PG16=NO bash server/deploy/migrate.sh >"$tmp" 2>&1; then
  echo UNEXPECTED_UNADAPTED_SUCCESS >&2; exit 1
fi
grep -Fq 'must be able to SET ROLE "ar_map_owner"' "$tmp" || { cat "$tmp"; exit 1; }
[[ "$(psql -X -Atc 'SELECT count(*) FROM ar_map_deploy.migrations')" == 6 ]]
[[ "$(psql -X -Atc "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'ar_map_%'")" == 0 ]]
echo MANAGED_PG16_ORIGINAL_BLOCK_CONFIRMED
export AR_MAP_MANAGED_PG16=YES
if bash server/deploy/migrate.sh; then
  psql -X -v ON_ERROR_STOP=1 -f server/deploy/install-signed-session-policy.sql
  expected="$(find server/db -maxdepth 1 -name '[0-9][0-9][0-9]_*.sql' | wc -l)"
  [[ "$(psql -X -Atc 'SELECT count(*) FROM ar_map_deploy.migrations')" == "$expected" ]]
  [[ "$(psql -X -Atc "SELECT count(*)=5 AND bool_and(NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) FROM pg_roles WHERE rolname IN ('ar_map_owner','ar_map_api','ar_map_identity','ar_map_exchange','ar_map_control')")" == t ]]
  [[ "$(psql -X -Atc "SELECT NOT has_database_privilege('ar_map_owner',current_database(),'CREATE') AND NOT has_function_privilege('ar_map_api','ar_map.issue_session(text,text,text,text,integer)','EXECUTE') AND NOT has_function_privilege('ar_map_exchange','ar_map.issue_session(text,text,text,text,integer)','EXECUTE') AND has_function_privilege('ar_map_exchange','ar_map.exchange_assertion(text,text,text,bigint,text,text)','EXECUTE') AND NOT has_table_privilege('ar_map_api','ar_map.sessions','SELECT')")" == t ]]
  # A second run must preserve all ledger records, including applied_at.
  before="$(psql -X -Atc "SELECT md5(string_agg(version||sha256||applied_at::text,',' ORDER BY version)) FROM ar_map_deploy.migrations")"
  bash server/deploy/migrate.sh
  [[ "$(psql -X -Atc "SELECT md5(string_agg(version||sha256||applied_at::text,',' ORDER BY version)) FROM ar_map_deploy.migrations")" == "$before" ]]
  echo MANAGED_PG16_MIGRATION_OK
else
  echo MANAGED_PG16_MIGRATION_BLOCKED >&2
  psql -X -Atc 'SELECT version FROM ar_map_deploy.migrations ORDER BY version'
  exit 1
fi
