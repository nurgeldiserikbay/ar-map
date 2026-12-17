#!/usr/bin/env bash
set -euo pipefail
# Hosted disposable service only. Never accept caller-provided DB credentials.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
for name in ${!PG@}; do [[ "$name" == PG_CLIENT_CONTAINER ]] || unset "$name"; done
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=studio_backup PGPASSWORD=ci-studio-backup-only PGDATABASE=studio_source
unset AR_MAP_MANAGED_PG16
umask 077
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
bash server/deploy/migrate.sh
for f in 022_studio_foundation studio_task_operations studio_task_read studio_review_payload studio_workers; do
 psql -X -v ON_ERROR_STOP=1 -f "server/studio/db/$f.sql"
done
psql -X -v ON_ERROR_STOP=1 -f server/studio/recovery/seed.sql
fingerprint() {
 psql -X -qAt -v ON_ERROR_STOP=1 -c "SELECT encode(sha256(convert_to(jsonb_build_array((SELECT jsonb_agg(to_jsonb(t) ORDER BY task_id) FROM ar_map.studio_tasks t WHERE space_id='retained-space'),(SELECT jsonb_agg(to_jsonb(r) ORDER BY task_id) FROM ar_map.studio_receipts r WHERE space_id='retained-space'),(SELECT jsonb_agg(to_jsonb(p) ORDER BY candidate_id) FROM ar_map.candidate_payloads p WHERE space_id='retained-space'))::text,'UTF8')),'hex')"
}
before="$(fingerprint)"
[[ "$before" =~ ^[0-9a-f]{64}$ ]]
bash server/deploy/backup.sh "$tmp/backup"
# Denial ledger must be captured AFTER the source erasure, independently of backup.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
SELECT ar_map.revoke_space(repeat('a',64),'erased-space');
SELECT ar_map.control_erase_space('erased-space',ar_map.control_erasure_plan('erased-space')->>'planDigest',true);
SQL
psql -X -qAt -v ON_ERROR_STOP=1 -c 'SELECT ar_map.recovery_denials()' >"$tmp/current-ledger.json"
psql -X -v ON_ERROR_STOP=1 -c 'CREATE DATABASE studio_restored'
export PGDATABASE=studio_restored AR_MAP_RESTORE_ISOLATED=YES
bash server/deploy/restore.sh "$tmp/backup"
[[ "$(fingerprint)" == "$before" ]]
psql -X -v ON_ERROR_STOP=1 -f server/studio/recovery/assert-held.sql
# Copy data as a psql variable; :'ledger' is SQL-quoted, never executable.
psql -X -v ON_ERROR_STOP=1 -v ledger="$(cat "$tmp/current-ledger.json")" <<'SQL'
SELECT ar_map.recovery_replay(:'ledger'::jsonb,true);
SELECT ar_map.recovery_replay(:'ledger'::jsonb,true);
SQL
psql -X -v ON_ERROR_STOP=1 -f server/studio/recovery/assert-replayed.sql
[[ "$(fingerprint)" == "$before" ]]
echo STUDIO_RECOVERY_REHEARSAL_OK
