#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Environment comes from a trusted secret manager; never source arbitrary files.
# Prevent implicit .env loading; do not print rendered Compose config.
export COMPOSE_DISABLE_ENV_FILE=1
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
node "$root/check.mjs"
compose(){ docker compose --project-name "armap-${AR_MAP_ENV}" -f "$root/compose.yaml" "$@"; }
compose config --quiet
compose up -d --wait --wait-timeout 90
printf 'Staging services ready on loopback; configure trusted TLS ingress separately.\n'
