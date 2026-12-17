#!/usr/bin/env bash
set -euo pipefail
# Disposable local-only preview. Never accepts an existing database connection.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$root"
for cmd in docker psql node npm; do command -v "$cmd" >/dev/null || { echo "Required: $cmd" >&2; exit 1; }; done
[[ "$(node -p 'Number(process.versions.node.split(".")[0])')" -ge 22 ]] || { echo "Node 22+ required" >&2; exit 1; }
# Install only locked dependencies; no lifecycle scripts.
npm ci --prefix server --ignore-scripts --no-audit --no-fund
unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE PGSERVICEFILE PGPASSFILE PGOPTIONS PGSSLMODE PGREQUIRESSL DATABASE_URL AR_MAP_MANAGED_PG16
export PGHOST=127.0.0.1 PGUSER=studio_admin PGDATABASE=studio_preview PGSSLMODE=disable
export PGPASSWORD="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
container=''
cleanup(){ if [[ -n "$container" ]]; then docker rm -f -v "$container" >/dev/null 2>&1 || true; fi; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
container="$(docker run -d --rm --publish 127.0.0.1::5432 --env POSTGRES_USER="$PGUSER" --env POSTGRES_DB="$PGDATABASE" --env POSTGRES_PASSWORD="$PGPASSWORD" postgres:16)"
export PGPORT="$(docker port "$container" 5432/tcp | sed -n 's/^127\.0\.0\.1:\([0-9]*\)$/\1/p')"
[[ "$PGPORT" =~ ^[0-9]+$ ]] || exit 1
ready=0
for i in {1..60}; do
 if psql -X -w -Atqc 'SELECT 1' >/dev/null 2>&1; then ready=1; break; fi
 sleep 1
done
[[ "$ready" == 1 ]] || { echo 'Preview database did not become ready' >&2; exit 1; }
bash server/deploy/migrate.sh
for f in 022_studio_foundation studio_task_operations studio_task_read studio_review_payload studio_workers; do
 psql -X -w -v ON_ERROR_STOP=1 -f "server/studio/db/$f.sql"
done
AR_MAP_LOCAL_PREVIEW=1 node server/studio/preview/local-preview.mjs
