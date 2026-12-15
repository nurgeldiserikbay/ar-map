#!/usr/bin/env bash
set -euo pipefail
# Synthetic local demo only, isolated from any existing staging installation.
[[ "${AR_MAP_LOCAL_SYNTHETIC_ONLY:-}" == YES ]] || { echo 'Set AR_MAP_LOCAL_SYNTHETIC_ONLY=YES'; exit 1; }
unset DOCKER_HOST DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
export COMPOSE_DISABLE_ENV_FILE=1
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
umask 077
tmp="$(mktemp -d)"
project="armap-local-$(openssl rand -hex 6)"
compose(){ docker --context default compose --project-name "$project" -f "$tmp/compose.yaml" "$@"; }
cleanup(){ compose down --volumes --remove-orphans >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# No external DB, credentials, public ports or production fixtures.
export LOCAL_ADMIN_PASSWORD="$(openssl rand -hex 24)"
export LOCAL_API_PASSWORD="$(openssl rand -hex 24)"
export LOCAL_EXCHANGE_PASSWORD="$(openssl rand -hex 24)"
mkdir "$tmp/tls"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=ARMap-Local-CA -keyout "$tmp/ca.key" -out "$tmp/tls/ca.crt" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj /CN=db.armap.test -keyout "$tmp/tls/server.key" -out "$tmp/server.csr" 2>/dev/null
printf 'subjectAltName=DNS:db.armap.test\nextendedKeyUsage=serverAuth\n' > "$tmp/ext"
openssl x509 -req -in "$tmp/server.csr" -CA "$tmp/tls/ca.crt" -CAkey "$tmp/ca.key" -CAcreateserial -days 2 -extfile "$tmp/ext" -out "$tmp/tls/server.crt" 2>/dev/null
chmod 644 "$tmp/tls/ca.crt" "$tmp/tls/server.crt"
export LOCAL_ISSUER="$(docker --context default run --rm --network none node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 node -e 'const {publicKey}=require("node:crypto").generateKeyPairSync("ed25519");console.log(JSON.stringify([{projectId:"local-demo",issuer:"local",kid:"demo",publicKeyPem:publicKey.export({type:"spki",format:"pem"})}]))')"
export LOCAL_ROOT="$root" LOCAL_TLS="$tmp/tls" LOCAL_IMAGE="$project:demo"
cat > "$tmp/compose.yaml" <<'YAML'
services:
  db:
    image: postgres:16
    environment:
      POSTGRES_USER: armap
      POSTGRES_PASSWORD: ${LOCAL_ADMIN_PASSWORD}
      POSTGRES_DB: armap_development
    entrypoint: [bash, -ec, 'cp /tls/server.key /tmp/pg.key; cp /tls/server.crt /tmp/pg.crt; chown postgres:postgres /tmp/pg.key /tmp/pg.crt; chmod 600 /tmp/pg.key; exec docker-entrypoint.sh postgres -c ssl=on -c ssl_key_file=/tmp/pg.key -c ssl_cert_file=/tmp/pg.crt']
    volumes:
      - ${LOCAL_TLS}:/tls:ro
      - dbdata:/var/lib/postgresql/data
      - ${LOCAL_ROOT}/server:/repo/server:ro
    networks:
      api_net:
        aliases: [db.armap.test]
      identity_net:
        aliases: [db.armap.test]
    healthcheck:
      test: [CMD, pg_isready, -U, armap, -d, armap_development]
      interval: 2s
      timeout: 3s
      retries: 30
  api:
    image: ${LOCAL_IMAGE}
    build:
      context: ${LOCAL_ROOT}
      dockerfile: server/Dockerfile
    environment:
      NODE_ENV: production
      HOST: 127.0.0.1
      PORT: "8080"
      MAP_FORBID_DIRECT_ISSUANCE: "1"
      DATABASE_URL: postgresql://local_api:${LOCAL_API_PASSWORD}@db.armap.test:5432/armap_development
      NODE_EXTRA_CA_CERTS: /ca.crt
    volumes:
      - ${LOCAL_TLS}/ca.crt:/ca.crt:ro
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    user: "1000:1000"
    mem_limit: 512m
    pids_limit: 128
    networks: [api_net]
  identity:
    image: ${LOCAL_IMAGE}
    command: [node, src/identity-main.mjs]
    environment:
      NODE_ENV: production
      IDENTITY_HOST: 127.0.0.1
      IDENTITY_PORT: "8081"
      IDENTITY_DATABASE_URL: postgresql://local_exchange:${LOCAL_EXCHANGE_PASSWORD}@db.armap.test:5432/armap_development
      IDENTITY_ISSUERS_JSON: ${LOCAL_ISSUER}
      NODE_EXTRA_CA_CERTS: /ca.crt
    volumes:
      - ${LOCAL_TLS}/ca.crt:/ca.crt:ro
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    user: "1000:1000"
    mem_limit: 512m
    pids_limit: 128
    networks: [identity_net]
networks:
  api_net: {}
  identity_net: {}
volumes:
  dbdata: {}
YAML
compose up -d --wait --wait-timeout 90 db
compose exec -T -e PGUSER=armap -e PGDATABASE=armap_development db bash /repo/server/deploy/migrate.sh
compose exec -T db psql -X -U armap -d armap_development -v ON_ERROR_STOP=1 -v api="$LOCAL_API_PASSWORD" -v exchange="$LOCAL_EXCHANGE_PASSWORD" <<'SQL'
CREATE ROLE local_api LOGIN PASSWORD :'api';
CREATE ROLE local_exchange LOGIN PASSWORD :'exchange';
GRANT ar_map_api TO local_api;
GRANT ar_map_exchange TO local_exchange;
INSERT INTO ar_map.projects(id) VALUES('local-demo');
SQL
compose exec -T db psql -X -U armap -d armap_development -v ON_ERROR_STOP=1 -f /repo/server/deploy/install-signed-session-policy.sql
compose build api
compose up -d --no-build api identity
for service in api identity; do
  port=8080; [[ "$service" != identity ]] || port=8081
  ready=0
  for i in $(seq 1 45); do
    if compose exec -T "$service" node -e 'fetch("http://127.0.0.1:"+process.argv[1]+"/readyz",{signal:AbortSignal.timeout(2000)}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))' "$port"; then ready=1; break; fi
    cid="$(compose ps -aq "$service")"
    if [[ -n "$cid" && "$(docker --context default inspect --format '{{.State.Running}}' "$cid")" == false ]]; then break; fi
    sleep 2
  done
  [[ "$ready" == 1 ]] || { compose logs --tail=40 api identity; exit 1; }
done
[[ "$(compose exec -T db psql -X -U armap -d armap_development -Atc "select count(distinct a.usename) from pg_stat_activity a join pg_stat_ssl s using(pid) where a.usename in ('local_api','local_exchange') and s.ssl")" == 2 ]]
echo LOCAL_SYNTHETIC_TLS_SMOKE_OK
