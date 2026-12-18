#!/usr/bin/env bash
set -euo pipefail
# Disposable hosted runner only, managed-role analogue (not a live provider).
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
for name in ${!PG@}; do unset "$name"; done
export PGHOST=127.0.0.1 PGPORT=5432 PGDATABASE=armap_probe PGUSER=armap_admin PGPASSWORD=ci-probe-admin-only AR_MAP_MANAGED_PG16=YES
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/server/db" "$tmp/server/deploy" "$tmp/infra/neon"
cp server/db/0[01][0-9]_*.sql server/db/02[01]_*.sql "$tmp/server/db/"
cp server/deploy/migrate.sh server/deploy/install-signed-session-policy.sql "$tmp/server/deploy/"
cp infra/neon/managed-role-probe.sh "$tmp/infra/neon/"
bash "$tmp/infra/neon/managed-role-probe.sh"
# Build and compare the reviewed source, then apply the exact tracked bytes.
bash server/studio/migration/build-candidate.sh "$tmp/generated.sql"
cmp "$tmp/generated.sql" server/db/022_studio.sql
# A pre-existing project, space and published map must survive the upgrade.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SET LOCAL ROLE ar_map_owner;
SELECT ar_map.control_create_project('upgrade-fixture');
SELECT ar_map.control_set_actor('upgrade-fixture','owner',false,true,true);
SELECT ar_map.control_set_actor('upgrade-fixture','worker',false,true,true);
SELECT ar_map.issue_session('upgrade-fixture','owner','upgrade-owner',repeat('a',64),900);
SELECT ar_map.issue_session('upgrade-fixture','worker','upgrade-worker',repeat('b',64),900);
SELECT ar_map.create_space(repeat('a',64),'upgrade-space','home');
SELECT ar_map.create_empty_map(repeat('a',64),'upgrade-space','map','frame');
SELECT ar_map.set_space_member(repeat('a',64),'upgrade-space','worker','contributor');
SELECT ar_map.ingest_candidate(repeat('b',64),'upgrade-space','map','frame',NULL,0,'device','key','candidate',convert_to('{"schema":1,"spaceId":"upgrade-space","mapId":"map","frameId":"frame","baseRevision":null,"convention":"RH_Y_UP","producer":"device","descriptorAlgorithm":null,"landmarks":[{"id":"p","position":[0,0,0],"descriptor":null,"observations":1}]}','UTF8'));
SELECT ar_map.manage_review(repeat('a',64),'upgrade-space','map','candidate',true);
SELECT ar_map.manage_publish(repeat('a',64),'upgrade-space','map','candidate',NULL,0,'revision');
COMMIT;
SQL
ledger() { psql -X -At -v ON_ERROR_STOP=1 -c "SELECT md5(string_agg(version||sha256||applied_at::text,',' ORDER BY version)) FROM ar_map_deploy.migrations $1"; }
map_digest() { psql -X -qAt -v ON_ERROR_STOP=1 -c "SET ROLE ar_map_owner; SELECT md5(row_to_json(r)::text) FROM ar_map.read_published_map(repeat('a',64),'upgrade-space','map') r"; }
old_ledger="$(ledger "WHERE version < '022'")"
old_map="$(map_digest)"
[[ "$old_map" =~ ^[0-9a-f]{32}$ ]]
candidate="$tmp/server/db/022_studio.sql"
cp server/db/022_studio.sql "$candidate"
bash "$tmp/server/deploy/migrate.sh"
[[ "$(ledger "WHERE version < '022'")" == "$old_ledger" ]]
[[ "$(map_digest)" == "$old_map" ]]
[[ "$(psql -X -Atc "SELECT count(*) FROM ar_map_deploy.migrations WHERE version='022_studio.sql'")" == 1 ]]
[[ "$(psql -X -Atc "SELECT sha256 FROM ar_map_deploy.migrations WHERE version='022_studio.sql'")" == "$(sha256sum "$candidate" | cut -d' ' -f1)" ]]
history="$tmp/server/db/023_studio_revision_history.sql"
old_022="$(ledger "WHERE version < '023'")"
cp server/db/023_studio_revision_history.sql "$history"
bash "$tmp/server/deploy/migrate.sh"
[[ "$(ledger "WHERE version < '023'")" == "$old_022" ]]
[[ "$(map_digest)" == "$old_map" ]]
[[ "$(psql -X -Atc "SELECT sha256 FROM ar_map_deploy.migrations WHERE version='023_studio_revision_history.sql'")" == "$(sha256sum "$history" | cut -d' ' -f1)" ]]
psql -X -v ON_ERROR_STOP=1 -f server/studio/migration/assert-disabled.sql
before="$(ledger '')"
bash "$tmp/server/deploy/migrate.sh"
[[ "$(ledger '')" == "$before" ]]
# The existing checksum guard must reject even harmless edits.
printf '\n-- changed after application\n' >>"$candidate"
if bash "$tmp/server/deploy/migrate.sh" >"$tmp/checksum.log" 2>&1; then
 echo STUDIO_UNEXPECTED_CHECKSUM_SUCCESS >&2; exit 1
fi
[[ "$(ledger '')" == "$before" ]]
[[ "$(map_digest)" == "$old_map" ]]
echo STUDIO_MANAGED_UPGRADE_REHEARSAL_OK
