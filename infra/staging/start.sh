#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Environment comes from a trusted secret manager; never source arbitrary files.
# Prevent implicit .env loading; do not print rendered Compose config.
export COMPOSE_DISABLE_ENV_FILE=1
node "$root/check.mjs"
docker compose -f "$root/compose.yaml" config --quiet
docker compose -f "$root/compose.yaml" up -d --wait --wait-timeout 90
printf 'Staging services ready on loopback; configure trusted TLS ingress separately.\n'
