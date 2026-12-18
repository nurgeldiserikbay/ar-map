#!/usr/bin/env bash
set -euo pipefail
# Disposable GitHub-hosted runner only. Never run against an existing host.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
export AR_MAP_ENV=staging COMPOSE_DISABLE_ENV_FILE=1 MAP_STUDIO_ENABLED=0
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
tmp="$(mktemp -d)"
compose(){ docker compose --project-name armap-staging -f infra/staging/compose.yaml -f "$tmp/ci.yaml" "$@"; }
cleanup(){
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  docker rm -f armap-ci-pg armap-ci-registry >/dev/null 2>&1 || true
  docker network rm armap-staging_api_net armap-staging_identity_net >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
# No host-wide trust changes; inject only a public test CA into the services.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=ARMap-CI-CA -keyout "$tmp/ca.key" -out "$tmp/ca.crt" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj /CN=db.armap.test -keyout "$tmp/server.key" -out "$tmp/server.csr" 2>/dev/null
printf 'subjectAltName=DNS:db.armap.test\nextendedKeyUsage=serverAuth\n' > "$tmp/ext"
openssl x509 -req -in "$tmp/server.csr" -CA "$tmp/ca.crt" -CAkey "$tmp/ca.key" -CAcreateserial -days 1 -extfile "$tmp/ext" -out "$tmp/server.crt" 2>/dev/null
chmod 644 "$tmp/ca.crt" "$tmp/server.crt"
docker network create armap-staging_api_net
docker network create armap-staging_identity_net
# DB is attached to both networks but no application container is attached to both.
docker run -d --name armap-ci-pg --network armap-staging_api_net --network-alias db.armap.test -p 127.0.0.1:15432:5432 \
  -e POSTGRES_USER=armap -e POSTGRES_PASSWORD=ci-admin-only-password -e POSTGRES_DB=armap_staging \
  -v "$tmp/server.key:/ci/server.key:ro" -v "$tmp/server.crt:/ci/server.crt:ro" \
  postgres:16 bash -ec 'cp /ci/server.key /tmp/pg.key; cp /ci/server.crt /tmp/pg.crt; chown postgres:postgres /tmp/pg.key /tmp/pg.crt; chmod 600 /tmp/pg.key; exec docker-entrypoint.sh postgres -c ssl=on -c ssl_key_file=/tmp/pg.key -c ssl_cert_file=/tmp/pg.crt'
docker network connect --alias db.armap.test armap-staging_identity_net armap-ci-pg
export PGHOST=127.0.0.1 PGPORT=15432 PGUSER=armap PGPASSWORD=ci-admin-only-password PGDATABASE=armap_staging PGSSLMODE=require
for i in $(seq 1 60); do if psql -X -Atc 'select 1' >/dev/null 2>&1; then break; fi; sleep 1; done
psql -X -Atc 'select 1'
bash server/deploy/migrate.sh
psql -X -v ON_ERROR_STOP=1 -f server/db/e2e_fixture.sql
psql -X -v ON_ERROR_STOP=1 -f server/deploy/install-signed-session-policy.sql
# Test-only local registry; no remote push or credentials.
docker run -d --name armap-ci-registry -p 127.0.0.1:15000:5000 registry:2
for i in $(seq 1 30); do if curl -fsS --max-time 2 http://127.0.0.1:15000/v2/ >/dev/null; then break; fi; sleep 1; done
docker tag armap:staging localhost:15000/armap:ci
docker push localhost:15000/armap:ci
export AR_MAP_IMAGE="$(docker image inspect localhost:15000/armap:ci --format '{{range .RepoDigests}}{{println .}}{{end}}' | grep '^localhost:15000/armap@sha256:' | head -n1)"
export DATABASE_URL=postgresql://ar_map_api_test:ci-api-only-password@db.armap.test:5432/armap_staging
export IDENTITY_DATABASE_URL=postgresql://ar_map_exchange_test:ci-exchange-only-password@db.armap.test:5432/armap_staging
export API_LOOPBACK_PORT=18080 IDENTITY_LOOPBACK_PORT=18081 MAP_BLOB_CACHE_DIR=/run/armap-cache
# Generate ephemeral issuer key only on this runner; private key never enters container or logs.
umask 077
export IDENTITY_ISSUERS_JSON="$(node --input-type=module -e "import {generateKeyPairSync} from 'node:crypto';import {writeFileSync} from 'node:fs';const {publicKey,privateKey}=generateKeyPairSync('ed25519');writeFileSync(process.argv[1],privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'});console.log(JSON.stringify(['exchange-e2e','studio-ci','studio-ci-other'].map(projectId=>({projectId,issuer:'game',kid:'ci',publicKeyPem:publicKey.export({type:'spki',format:'pem'})}))))" "$tmp/studio-issuer.pem")"
umask 022
psql -X -v ON_ERROR_STOP=1 <<'SQL'
SELECT ar_map.control_create_project('studio-ci');
SELECT ar_map.control_create_project('studio-ci-other');
SELECT ar_map.control_set_actor('studio-ci','owner',false,true,true);
SELECT ar_map.control_set_actor('studio-ci','worker',false,true,true);
SELECT ar_map.control_set_actor('studio-ci','reviewer',false,true,true);
SELECT ar_map.control_set_actor('studio-ci-other','owner',false,true,true);
SQL
# Only CI overlay: trust the ephemeral CA and use the two pre-created DB networks.
# All service commands, ports, resource limits and security settings come from staging.
cat > "$tmp/ci.yaml" <<EOF
services:
  api:
    environment:
      NODE_EXTRA_CA_CERTS: /ci/ca.crt
    volumes:
      - $tmp/ca.crt:/ci/ca.crt:ro
  identity:
    environment:
      NODE_EXTRA_CA_CERTS: /ci/ca.crt
    volumes:
      - $tmp/ca.crt:/ci/ca.crt:ro
networks:
  api_net:
    external: true
    name: armap-staging_api_net
  identity_net:
    external: true
    name: armap-staging_identity_net
EOF
node infra/staging/check.mjs
compose config --quiet
compose up -d --wait --wait-timeout 90
bash infra/staging/smoke.sh
for service in api identity; do
  id="$(compose ps -q "$service")"
  [[ "$(docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' "$id")" == true ]]
  [[ "$(docker inspect --format '{{len .NetworkSettings.Networks}}' "$id")" == 1 ]]
  [[ "$(compose exec -T "$service" id -u)" == 1000 ]]
done
# Prove both live role connections use TLS, not just a successful TCP connection.
[[ "$(psql -X -Atc "select count(distinct a.usename) from pg_stat_activity a join pg_stat_ssl s using(pid) where a.usename in ('ar_map_api_test','ar_map_exchange_test') and s.ssl")" == 2 ]]
compose restart api identity
compose up -d --wait --wait-timeout 90
bash infra/staging/smoke.sh
# Exercise the actual immutable container and TLS database, not only a preview process.
studio_url="http://127.0.0.1:$API_LOOPBACK_PORT/v1/spaces/studio-ci/maps/map/studio/tasks"
studio_status(){ curl --noproxy '*' -sS --connect-timeout 2 --max-time 5 -o /dev/null -w '%{http_code}' "$studio_url"; }
[[ "$(studio_status)" == 404 ]]
# Drain before changing the policy; no real traffic on this disposable runner.
compose stop api
psql -X -v ON_ERROR_STOP=1 -f server/deploy/install-studio-policy.sql
export MAP_STUDIO_ENABLED=1
node infra/staging/check.mjs
compose up -d --wait --wait-timeout 90 api
bash infra/staging/smoke.sh
[[ "$(studio_status)" == 401 ]]
node .github/scripts/studio-signed-compose.mjs "$tmp/studio-issuer.pem" "$tmp/studio-evidence.json"
bash .github/scripts/staging-gateway-ci.sh "$tmp/studio-issuer.pem" "$tmp/studio-gateway-evidence.json"
rm -f "$tmp/studio-issuer.pem"
compose stop api
export MAP_STUDIO_ENABLED=0
psql -X -v ON_ERROR_STOP=1 -f server/deploy/disable-studio-policy.sql
compose up -d --wait --wait-timeout 90 api
bash infra/staging/smoke.sh
[[ "$(studio_status)" == 404 ]]
# Post-disable data persistence: compare the actual published payload against its SHA-256.
for evidence in "$tmp/studio-evidence.json" "$tmp/studio-gateway-evidence.json"; do
read -r studio_space studio_map studio_digest < <(node -e 'const x=JSON.parse(require("node:fs").readFileSync(process.argv[1]));for(const k of ["spaceId","mapId"])if(!/^[a-f0-9-]{36}$/.test(x[k]))process.exit(1);if(!/^[a-f0-9]{64}$/.test(x.digest))process.exit(1);console.log(x.spaceId,x.mapId,x.digest)' "$evidence")
[[ "$(psql -X -Atc "SELECT encode(sha256(p.body),'hex') FROM ar_map.maps m JOIN ar_map.revisions r ON (r.space_id,r.map_id,r.id)=(m.space_id,m.id,m.head_revision) JOIN ar_map.candidate_payloads p ON (p.space_id,p.map_id,p.candidate_id)=(r.space_id,r.map_id,r.candidate_id) WHERE m.space_id='$studio_space' AND m.id='$studio_map'")" == "$studio_digest" ]]
done
echo COMPOSE_STUDIO_OPT_IN_ROLLBACK_OK
echo COMPOSE_TLS_RUNTIME_OK
source .github/scripts/staging-monitoring-ci.sh

source .github/scripts/staging-release-ci.sh
