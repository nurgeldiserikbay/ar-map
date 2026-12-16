#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
umask 077
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GUARD_LOG="$tmp/calls" GUARD_MODE=ok
export PATH="$tmp:$PATH"
# Stub psql: no network and no real credentials.
cat > "$tmp/psql" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
[[ "${PGSERVICE:-}" == armap_neon && -f "${PGSERVICEFILE:-}" ]]
[[ "$(stat -c %a "$PGSERVICEFILE")" == 600 ]]
grep -Fxq 'host=ep-floral-dawn-bhz90oqd.c-10.eu-central-1.aws.neon.tech' "$PGSERVICEFILE"
grep -Fxq 'dbname=armap_staging' "$PGSERVICEFILE"
grep -Fxq 'user=armap_admin' "$PGSERVICEFILE"
grep -Fxq 'sslmode=verify-full' "$PGSERVICEFILE"
grep -Fxq 'gssencmode=disable' "$PGSERVICEFILE"
[[ -z "${PGHOSTADDR:-}${PGOPTIONS:-}${PGSSLNEGOTIATION:-}${PGGSSENCMODE:-}${AR_MAP_NEON_DATABASE_URL:-}" ]]
printf 'psql\n' >> "$GUARD_LOG"
if [[ "$GUARD_MODE" == fail ]]; then echo 'synthetic-sensitive-diagnostic' >&2; exit 1; fi
if [[ "$GUARD_MODE" == wrong ]]; then echo f; else echo t; fi
MOCK
chmod 700 "$tmp/psql"
host=ep-floral-dawn-bhz90oqd.c-10.eu-central-1.aws.neon.tech
valid="postgresql://armap_admin:synthetic-password@$host/armap_staging"
check_rejected(){
  : > "$GUARD_LOG"
  if AR_MAP_NEON_DATABASE_URL="$1" AR_MAP_NEON_APPLY=false bash infra/neon/migrate-synthetic.sh > "$tmp/output" 2>&1; then exit 1; fi
  [[ ! -s "$GUARD_LOG" ]]
  grep -Fxq INVALID_NEON_TARGET "$tmp/output"
  ! grep -q synthetic-password "$tmp/output"
}
for url in "" "https://armap_admin:synthetic-password@$host/armap_staging" "postgresql://armap_admin:synthetic-password@other.neon.tech/armap_staging" "postgresql://armap_admin:synthetic-password@$host/other" "postgresql://other:synthetic-password@$host/armap_staging" "postgresql://armap_admin:synthetic-password@$host:5433/armap_staging" "postgresql://armap_admin:x%0Ahost=other@$host/armap_staging"; do
  check_rejected "$url"
done
: > "$GUARD_LOG"
if AR_MAP_NEON_DATABASE_URL="$valid" AR_MAP_NEON_APPLY=maybe bash infra/neon/migrate-synthetic.sh > "$tmp/output" 2>&1; then exit 1; fi
[[ ! -s "$GUARD_LOG" ]]
grep -Fxq INVALID_NEON_APPLY "$tmp/output"
AR_MAP_NEON_DATABASE_URL="$valid?sslmode=disable" AR_MAP_NEON_APPLY=false PGHOSTADDR=127.0.0.1 PGOPTIONS=bad PGSSLNEGOTIATION=direct PGGSSENCMODE=require bash infra/neon/migrate-synthetic.sh > "$tmp/output"
grep -Fxq NEON_TARGET_PREFLIGHT_OK "$tmp/output"
[[ "$(wc -l < "$GUARD_LOG")" == 1 ]]
for mode in fail wrong; do
  : > "$GUARD_LOG"
  if GUARD_MODE="$mode" AR_MAP_NEON_DATABASE_URL="$valid" AR_MAP_NEON_APPLY=true bash infra/neon/migrate-synthetic.sh > "$tmp/output" 2>&1; then exit 1; fi
  [[ "$(wc -l < "$GUARD_LOG")" == 1 ]]
  ! grep -q synthetic-sensitive-diagnostic "$tmp/output"
done
echo NEON_MIGRATION_GUARDS_OK
