#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
# Called while the disposable Compose services are healthy. Optional issuer/evidence paths enable Studio acceptance.
[[ "$#" == 0 || ( "$#" == 2 && "${MAP_STUDIO_ENABLED:-}" == 1 ) ]]
tmp="$(mktemp -d /tmp/armap-gateway-XXXXXXXX)"
cleanup(){ status=$?; sudo sed -i '/# armap-ci-probe$/d' /etc/hosts 2>/dev/null || true; if [[ "$status" != 0 ]]; then docker logs armap-ci-gateway 2>&1 || true; fi; docker rm -f armap-ci-gateway >/dev/null 2>&1 || true; sudo ip addr del 10.253.254.1/32 dev lo 2>/dev/null || true; rm -rf "$tmp"; }
trap cleanup EXIT
sudo ip addr add 10.253.254.1/32 dev lo
export API_DOMAIN=api.armap.test IDENTITY_DOMAIN=identity.armap.test IDENTITY_PRIVATE_IP=10.253.254.1
export API_HTTPS_PORT=18443 IDENTITY_HTTPS_PORT=18444 GATEWAY_TLS_DIR=/ci/tls
mkdir "$tmp/tls"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=Gateway-CI-CA -keyout "$tmp/ca.key" -out "$tmp/ca.crt" 2>/dev/null
for service in api identity; do
  openssl req -newkey rsa:2048 -nodes -subj "/CN=$service.armap.test" -keyout "$tmp/tls/$service-key.pem" -out "$tmp/$service.csr" 2>/dev/null
  printf 'subjectAltName=DNS:%s.armap.test\nextendedKeyUsage=serverAuth\n' "$service" > "$tmp/ext"
  openssl x509 -req -in "$tmp/$service.csr" -CA "$tmp/ca.crt" -CAkey "$tmp/ca.key" -CAcreateserial -days 1 -extfile "$tmp/ext" -out "$tmp/tls/$service-fullchain.pem" 2>/dev/null
done
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=Game-CI-CA -keyout "$tmp/client-ca.key" -out "$tmp/tls/game-client-ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj /CN=CI-game -keyout "$tmp/client.key" -out "$tmp/client.csr" 2>/dev/null
printf 'extendedKeyUsage=clientAuth\n' > "$tmp/ext"
openssl x509 -req -in "$tmp/client.csr" -CA "$tmp/tls/game-client-ca.pem" -CAkey "$tmp/client-ca.key" -CAcreateserial -days 1 -extfile "$tmp/ext" -out "$tmp/client.crt" 2>/dev/null
node infra/gateway/render.mjs > "$tmp/gateway.conf"
printf 'events {}\nhttp { include /ci/gateway.conf; }\n' > "$tmp/nginx.conf"
docker run --rm --network host -v "$tmp:/ci:ro" nginx:stable nginx -t -c /ci/nginx.conf
docker run -d --name armap-ci-gateway --network host -v "$tmp:/ci:ro" nginx:stable nginx -c /ci/nginx.conf -g 'daemon off;'
api(){ curl --noproxy '*' --silent --show-error --max-time 5 --connect-timeout 2 --cacert "$tmp/ca.crt" --resolve api.armap.test:18443:127.0.0.1 "$@"; }
identity(){ curl --noproxy '*' --silent --show-error --max-time 5 --connect-timeout 2 --cacert "$tmp/ca.crt" --resolve identity.armap.test:18444:10.253.254.1 "$@"; }
expect(){ local label="$1" expected="$2" actual="$3"; printf '%s: HTTP %s (expected %s)\n' "$label" "$actual" "$expected"; [[ "$actual" == "$expected" ]]; }
ready=0
for i in $(seq 1 20); do if api -o /dev/null https://api.armap.test:18443/healthz; then ready=1; break; fi; sleep 1; done
[[ "$ready" == 1 ]] || { echo 'Gateway did not start'; exit 1; }
expect 'Public health blocked' 404 "$(api -o /dev/null -w '%{http_code}' https://api.armap.test:18443/healthz)"
expect 'API authentication' 401 "$(api -o "$tmp/api-body" -w '%{http_code}' -H 'Content-Type: application/json' -d '{}' https://api.armap.test:18443/v1/spaces)"
node -e 'const x=JSON.parse(require("node:fs").readFileSync(process.argv[1]));if(x.code!=="AUTH_REQUIRED")process.exit(1)' "$tmp/api-body"
expect 'Unsupported API method' 405 "$(api -o /dev/null -w '%{http_code}' https://api.armap.test:18443/v1/spaces)"
api -D "$tmp/headers" -o /dev/null -H 'Content-Type: application/json' -d '{}' https://api.armap.test:18443/v1/spaces
grep -qi '^strict-transport-security: max-age=86400' "$tmp/headers"
# Client without a certificate must not reach the identity endpoint.
code="$(identity -o /dev/null -w '%{http_code}' -X POST https://identity.armap.test:18444/v1/session/exchange || true)"
printf 'No client certificate: HTTP %s\n' "$code"
[[ "$code" == 000 || "$code" == 400 || "$code" == 496 ]]
# Certificate accepted, but the application still rejects an invalid assertion.
expect 'Identity method restriction' 405 "$(identity --cert "$tmp/client.crt" --key "$tmp/client.key" -o /dev/null -w '%{http_code}' https://identity.armap.test:18444/v1/session/exchange)"
code="$(identity --cert "$tmp/client.crt" --key "$tmp/client.key" -o "$tmp/identity-body" -w '%{http_code}' -H 'Content-Type: application/json' -d '{}' https://identity.armap.test:18444/v1/session/exchange)"
printf 'Invalid assertion with trusted client cert: HTTP %s\n' "$code"
expect 'Malformed assertion body' 400 "$code"
node -e 'const x=JSON.parse(require("node:fs").readFileSync(process.argv[1]));if(x.code!=="REQUEST")process.exit(1)' "$tmp/identity-body"
echo GATEWAY_TLS_MTLS_RUNTIME_OK
if [[ "$#" == 2 ]]; then
  # The edge must reject one byte over the exact envelope limit before forwarding (no token/body).
  expect 'Studio oversized envelope' 413 "$(api -o /dev/null -w '%{http_code}' -X POST -H 'Content-Length: 10493957' -H 'Content-Type: application/octet-stream' https://api.armap.test:18443/v1/spaces/ci/maps/ci/studio/tasks/ci/capture)"
  node .github/scripts/studio-signed-compose.mjs "$1" "$2" "$tmp"
fi
# Test real probe with DNS and CA trust on this disposable runner.
printf '127.0.0.1 api.armap.test # armap-ci-probe\n' | sudo tee -a /etc/hosts >/dev/null
export AR_MAP_PROBE_ORIGIN=https://api.armap.test:18443
NODE_EXTRA_CA_CERTS="$tmp/ca.crt" node infra/monitoring/external-probe.mjs
if env -u NODE_EXTRA_CA_CERTS node infra/monitoring/external-probe.mjs; then
  echo 'Untrusted certificate accepted' >&2; exit 1
fi
docker stop armap-ci-gateway >/dev/null
if NODE_EXTRA_CA_CERTS="$tmp/ca.crt" node infra/monitoring/external-probe.mjs; then
  echo 'Stopped gateway accepted' >&2; exit 1
fi
sudo sed -i '/# armap-ci-probe$/d' /etc/hosts
echo EXTERNAL_PROBE_FAILURE_DETECTION_OK
