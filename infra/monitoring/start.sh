#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export COMPOSE_DISABLE_ENV_FILE=1
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
node "$root/validate.mjs"
[[ "${AR_MAP_INGRESS_DRAINED:-}" == YES ]] || { echo 'DRAIN_INGRESS_FIRST' >&2; exit 1; }
compose(){ docker compose --project-name armap-staging -f "$root/../staging/compose.yaml" -f "$root/compose.override.yaml" "$@"; }
compose config --quiet
# Recreate shared-network collectors with the services, not against stale namespaces.
compose up -d --wait --wait-timeout 90 --force-recreate
echo 'MONITORING_STARTED_VERIFY_SCRAPES_BEFORE_OPENING_INGRESS'
