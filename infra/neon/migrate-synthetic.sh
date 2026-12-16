#!/usr/bin/env bash
set -euo pipefail
# Only the dedicated disposable-data Neon project. Never accepts another host.
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
umask 077
# Refuse ambiguous apply flags instead of silently interpreting them.
[[ "${AR_MAP_NEON_APPLY:-false}" =~ ^(true|false)$ ]] || { echo INVALID_NEON_APPLY; exit 1; }
# Construct a private libpq service file from the secret; no secret in argv.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export AR_MAP_NEON_SERVICE_FILE="$tmp/service"
node --input-type=module <<'JS'
import {writeFileSync} from 'node:fs';
try {
 const u=new URL(process.env.AR_MAP_NEON_DATABASE_URL);
 const host='ep-floral-dawn-bhz90oqd.c-10.eu-central-1.aws.neon.tech';
 if(u.protocol!=='postgresql:'||u.hostname!==host||u.port&&u.port!=='5432'||u.pathname!=='/armap_staging'||decodeURIComponent(u.username)!=='armap_admin'||u.hash)throw Error();
 const password=decodeURIComponent(u.password);
 if(!password||/[\r\n\x00]/.test(password)||password.trim()!==password)throw Error();
 // Ignore URI connection options. Require hostname verification with system roots.
 writeFileSync(process.env.AR_MAP_NEON_SERVICE_FILE,'[armap_neon]\nhost='+host+'\nport=5432\ndbname=armap_staging\nuser=armap_admin\npassword='+password+'\nsslmode=verify-full\ngssencmode=disable\nsslrootcert=/etc/ssl/certs/ca-certificates.crt\nconnect_timeout=15\n',{mode:0o600});
}catch{console.error('INVALID_NEON_TARGET');process.exit(1)}
JS
unset AR_MAP_NEON_DATABASE_URL
# Remove all inherited libpq overrides, including less common TLS/GSS settings.
for name in ${!PG@}; do unset "$name"; done
export PGSERVICEFILE="$tmp/service" PGSERVICE=armap_neon
# Do not print SQL errors: provider diagnostics might include sensitive context.
run(){ if ! "$@" >"$tmp/log" 2>&1; then echo NEON_STEP_FAILED >&2; exit 1; fi; }
run psql -X -At -v ON_ERROR_STOP=1 -c "SELECT current_database()='armap_staging' AND current_user='armap_admin' AND current_setting('server_version_num')::int BETWEEN 160000 AND 169999 AND (SELECT rolcreaterole FROM pg_roles WHERE rolname=current_user)"
[[ "$(cat "$tmp/log")" == t ]] || exit 1
echo NEON_TARGET_PREFLIGHT_OK
if [[ "${AR_MAP_NEON_APPLY:-false}" != true ]]; then exit 0; fi
# Use the exact existing migrator, including its advisory lock and ledger.
export AR_MAP_MANAGED_PG16=YES
run bash server/deploy/migrate.sh
run psql -X -v ON_ERROR_STOP=1 -f server/deploy/install-signed-session-policy.sql
run psql -X -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM ar_map_deploy.migrations"
expected="$(find server/db -maxdepth 1 -name '[0-9][0-9][0-9]_*.sql' | wc -l)"
[[ "$(cat "$tmp/log")" == "$expected" ]] || exit 1
run psql -X -At -v ON_ERROR_STOP=1 -c "SELECT count(*)=5 AND bool_and(NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) FROM pg_roles WHERE rolname IN ('ar_map_owner','ar_map_api','ar_map_identity','ar_map_exchange','ar_map_control')"
[[ "$(cat "$tmp/log")" == t ]] || exit 1
run psql -X -At -v ON_ERROR_STOP=1 -c "SELECT NOT has_function_privilege('ar_map_api','ar_map.issue_session(text,text,text,text,integer)','EXECUTE') AND NOT has_function_privilege('ar_map_exchange','ar_map.issue_session(text,text,text,text,integer)','EXECUTE') AND has_function_privilege('ar_map_exchange','ar_map.exchange_assertion(text,text,text,bigint,text,text)','EXECUTE') AND NOT has_table_privilege('ar_map_api','ar_map.sessions','SELECT')"
[[ "$(cat "$tmp/log")" == t ]] || exit 1
echo NEON_SCHEMA_AND_POLICY_OK
