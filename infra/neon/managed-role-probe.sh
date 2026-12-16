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
# Preserve the original migration files and ledger. A failure must be visible
# as an incompatibility, not silently bypassed by superuser execution.
if bash server/deploy/migrate.sh; then
  psql -X -v ON_ERROR_STOP=1 -f server/deploy/install-signed-session-policy.sql
  expected="$(find server/db -maxdepth 1 -name '[0-9][0-9][0-9]_*.sql' | wc -l)"
  [[ "$(psql -X -Atc 'SELECT count(*) FROM ar_map_deploy.migrations')" == "$expected" ]]
  [[ "$(psql -X -Atc "SELECT count(*)=5 AND bool_and(NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) FROM pg_roles WHERE rolname IN ('ar_map_owner','ar_map_api','ar_map_identity','ar_map_exchange','ar_map_control')")" == t ]]
  echo MANAGED_PG16_MIGRATION_OK
else
  echo MANAGED_PG16_MIGRATION_BLOCKED >&2
  psql -X -Atc 'SELECT version FROM ar_map_deploy.migrations ORDER BY version'
  exit 1
fi
