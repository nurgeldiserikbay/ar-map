#!/usr/bin/env bash
set -euo pipefail
# CI disposable host-network staging containers only. No production credentials.
api=armap-api-smoke
identity=armap-identity-smoke
cleanup(){ docker rm -f "$api" "$identity" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
issuer="$(node --input-type=module -e "import {generateKeyPairSync} from 'node:crypto';const {publicKey}=generateKeyPairSync('ed25519');console.log(JSON.stringify([{projectId:'exchange-e2e',issuer:'game',kid:'ci',publicKeyPem:publicKey.export({type:'spki',format:'pem'})}]))")"
docker run -d --name "$api" --network host --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 512m -e DATABASE_URL -e PORT=18080 armap:staging
IDENTITY_ISSUERS_JSON="$issuer" docker run -d --name "$identity" --network host --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 512m -e IDENTITY_DATABASE_URL -e IDENTITY_ISSUERS_JSON -e IDENTITY_PORT=18081 armap:staging node src/identity-main.mjs
for port in 18080 18081; do
 ok=0
 for attempt in $(seq 1 30); do
  if curl --fail --silent --connect-timeout 1 --max-time 3 "http://127.0.0.1:$port/readyz" >/dev/null; then ok=1; break; fi
  sleep 1
 done
 [[ "$ok" == 1 ]] || { docker logs "$api"; docker logs "$identity"; exit 1; }
 curl --fail --silent --connect-timeout 1 --max-time 3 "http://127.0.0.1:$port/healthz"
done
[[ "$(docker exec "$api" id -u)" != 0 ]]
[[ "$(docker exec "$identity" id -u)" != 0 ]]
