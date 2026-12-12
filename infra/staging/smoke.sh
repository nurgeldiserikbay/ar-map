#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
node "$root/check.mjs"
for port in "$API_LOOPBACK_PORT" "$IDENTITY_LOOPBACK_PORT"; do
 for route in healthz readyz; do
  curl --noproxy '*' --fail --silent --show-error --connect-timeout 2 --max-time 5 "http://127.0.0.1:$port/$route" >/dev/null
 done
done
printf 'Both staging services respond to health and readiness probes.\n'
