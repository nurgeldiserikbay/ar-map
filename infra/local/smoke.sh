#!/usr/bin/env bash
set -euo pipefail
# Synthetic local demo only, isolated from any existing staging installation.
[[ "${AR_MAP_LOCAL_SYNTHETIC_ONLY:-}" == YES ]] || { echo 'Set AR_MAP_LOCAL_SYNTHETIC_ONLY=YES'; exit 1; }
unset DOCKER_HOST DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
export COMPOSE_DISABLE_ENV_FILE=1
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
umask 077
# Persistent mode is explicit and uses a private, dedicated state directory.
mode="${1:-smoke}"
[[ $# -le 1 && "$mode" =~ ^(smoke|start|stop|status|restart-test|https-test)$ ]] || exit 1
persistent=0
if [[ "$mode" == start || "$mode" == stop || "$mode" == status ]]; then
  persistent=1
  tmp="${AR_MAP_LOCAL_STATE_DIR:?Set an absolute private local state directory}"
  [[ "$tmp" == /* && ! -L "$tmp" ]] || exit 1
  if [[ ! -d "$tmp" ]]; then [[ "$mode" == start ]] || exit 1; mkdir -m 700 -- "$tmp"; fi
  [[ "$(realpath -e -- "$tmp")" == "$tmp" && "$(stat -c '%a:%u' "$tmp")" == "700:$(id -u)" ]] || exit 1
else
  tmp="$(mktemp -d)"
fi
exec 9>"$tmp/local.lock"
flock -n 9 || { echo LOCAL_OPERATION_IN_PROGRESS; exit 1; }
if [[ -f "$tmp/project" ]]; then
  read -r project < "$tmp/project"
else
  [[ "$mode" == start || "$persistent" == 0 ]] || exit 1
  project="armap-local-$(openssl rand -hex 6)"
  printf '%s\n' "$project" > "$tmp/project"
fi
[[ "$project" =~ ^armap-local-[a-f0-9]{12}$ ]] || exit 1
compose(){
  local files=(-f "$tmp/compose.yaml")
  [[ ! -f "$tmp/https.yaml" ]] || files+=(-f "$tmp/https.yaml")
  docker --context default compose --project-name "$project" "${files[@]}" "$@"
}
cleanup(){
  if [[ "$persistent" == 0 ]]; then
    compose down --volumes --remove-orphans >/dev/null 2>&1 || true
    rm -rf "$tmp"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# No external DB, credentials, public ports or production fixtures.
if [[ -f "$tmp/credentials" ]]; then
  mapfile -t values < "$tmp/credentials"
  [[ "${#values[@]}" == 3 ]] || exit 1
  for value in "${values[@]}"; do [[ "$value" =~ ^[a-f0-9]{48}$ ]] || exit 1; done
  export LOCAL_ADMIN_PASSWORD="${values[0]}" LOCAL_API_PASSWORD="${values[1]}" LOCAL_EXCHANGE_PASSWORD="${values[2]}"
else
  [[ "$mode" == start || "$persistent" == 0 ]] || exit 1
  export LOCAL_ADMIN_PASSWORD="$(openssl rand -hex 24)"
  export LOCAL_API_PASSWORD="$(openssl rand -hex 24)"
  export LOCAL_EXCHANGE_PASSWORD="$(openssl rand -hex 24)"
  printf '%s\n' "$LOCAL_ADMIN_PASSWORD" "$LOCAL_API_PASSWORD" "$LOCAL_EXCHANGE_PASSWORD" > "$tmp/credentials"
fi
if [[ ! -f "$tmp/issuer.json" ]]; then
  [[ "$mode" == start || "$persistent" == 0 ]] || exit 1
  docker --context default run --rm --network none node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 node -e 'const {publicKey}=require("node:crypto").generateKeyPairSync("ed25519");console.log(JSON.stringify([{projectId:"local-demo",issuer:"local",kid:"demo",publicKeyPem:publicKey.export({type:"spki",format:"pem"})}]))' > "$tmp/issuer.json.new"
  mv "$tmp/issuer.json.new" "$tmp/issuer.json"
fi
# Explicit operator mode only; private signer stays in owner-only host state.
operator="${AR_MAP_LOCAL_OPERATOR_SESSIONS:-NO}"
[[ "$operator" == YES || "$operator" == NO ]] || exit 1
if [[ "$mode" == https-test || ( "$mode" == start && "$operator" == YES ) ]]; then
  if [[ "$mode" == start && -z "${AR_MAP_LOCAL_HTTPS_BIND:-}" ]]; then echo 'Operator mode requires explicit HTTPS bind'; exit 1; fi
  if [[ ! -f "$tmp/test-signer.pem" ]]; then
    openssl genpkey -algorithm ED25519 -out "$tmp/test-signer.pem"
  fi
  openssl pkey -in "$tmp/test-signer.pem" -pubout -out "$tmp/test-signer.pub"
  docker --context default run --rm -i --network none node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 node -e 'const publicKeyPem=require("node:fs").readFileSync(0,"utf8");console.log(JSON.stringify([{projectId:"local-demo",issuer:"local",kid:"demo",publicKeyPem}]))' < "$tmp/test-signer.pub" > "$tmp/issuer.json"
fi
# Disabling operator mode rotates away from its public signing key.
if [[ "$mode" == start && "$operator" == NO && -f "$tmp/test-signer.pem" ]]; then
  docker --context default run --rm --network none node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 node -e 'const {publicKey}=require("node:crypto").generateKeyPairSync("ed25519");console.log(JSON.stringify([{projectId:"local-demo",issuer:"local",kid:"demo",publicKeyPem:publicKey.export({type:"spki",format:"pem"})}]))' > "$tmp/issuer.json.new"
  mv "$tmp/issuer.json.new" "$tmp/issuer.json"
  rm -f "$tmp/test-signer.pem" "$tmp/test-signer.pub"
fi
export LOCAL_ISSUER="$(cat "$tmp/issuer.json")"
export LOCAL_ROOT="$root" LOCAL_TLS="$tmp/tls" LOCAL_IMAGE="$project:demo"
# HTTPS is opt-in; only explicit private IPv4 or loopback, never wildcard.
export LOCAL_HTTPS_BIND="${AR_MAP_LOCAL_HTTPS_BIND:-}"
if [[ "$mode" == https-test ]]; then LOCAL_HTTPS_BIND=127.0.0.1; fi
if [[ -n "$LOCAL_HTTPS_BIND" ]]; then
  [[ "$mode" == start || "$mode" == https-test || "$mode" == stop || "$mode" == status ]] || exit 1
  [[ "$LOCAL_HTTPS_BIND" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || exit 1
  IFS=. read -r a b c d <<< "$LOCAL_HTTPS_BIND"
  for octet in "$a" "$b" "$c" "$d"; do
    [[ "$octet" =~ ^(0|[1-9][0-9]{0,2})$ ]] && (( octet <= 255 )) || exit 1
  done
  [[ "$LOCAL_HTTPS_BIND" == 127.0.0.1 || "$a" == 10 || ( "$a" == 172 && "$b" -ge 16 && "$b" -le 31 ) || ( "$a" == 192 && "$b" == 168 ) ]] || exit 1
fi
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
if [[ "$mode" == stop ]]; then compose down --remove-orphans; echo LOCAL_DATA_RETAINED; exit 0; fi
if [[ "$mode" == status ]]; then compose ps; exit 0; fi
# Rotate the short-lived synthetic CA before every start. Stop old containers first
# so they cannot retain outdated certificate mounts. Never remove the DB volume.
# Existing overlay must be used for teardown even if HTTPS is now disabled.
# Its bind is literal and validated when written, not read from caller env.
compose down --remove-orphans
rm -f "$tmp/https.yaml"
mkdir -p "$tmp/tls"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=ARMap-Local-CA -keyout "$tmp/ca.key" -out "$tmp/tls/ca.crt" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj /CN=db.armap.test -keyout "$tmp/tls/server.key" -out "$tmp/server.csr" 2>/dev/null
printf 'subjectAltName=DNS:db.armap.test\nextendedKeyUsage=serverAuth\n' > "$tmp/ext"
openssl x509 -req -in "$tmp/server.csr" -CA "$tmp/tls/ca.crt" -CAkey "$tmp/ca.key" -CAcreateserial -days 2 -extfile "$tmp/ext" -out "$tmp/tls/server.crt" 2>/dev/null
chmod 644 "$tmp/tls/ca.crt" "$tmp/tls/server.crt"
if [[ -n "$LOCAL_HTTPS_BIND" ]]; then
  mkdir -p "$tmp/https"
  # Separate short-lived client trust root, never expose DB CA private key.
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=ARMap-Local-HTTPS-CA -keyout "$tmp/https-ca.key" -out "$tmp/https/ca.crt" 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj /CN=ARMap-Local-HTTPS -keyout "$tmp/https/server.key" -out "$tmp/https.csr" 2>/dev/null
  printf 'subjectAltName=IP:%s\nextendedKeyUsage=serverAuth\n' "$LOCAL_HTTPS_BIND" > "$tmp/https.ext"
  openssl x509 -req -in "$tmp/https.csr" -CA "$tmp/https/ca.crt" -CAkey "$tmp/https-ca.key" -CAcreateserial -days 2 -extfile "$tmp/https.ext" -out "$tmp/https/server.crt" 2>/dev/null
  chmod 644 "$tmp/https/ca.crt" "$tmp/https/server.crt"
  cp "$root/infra/local/nginx.conf" "$tmp/https/nginx.conf"
  # nginx sidecar shares only API namespace; no route to identity service.
  cat > "$tmp/https.yaml" <<EOF
services:
  api:
    ports:
      - "$LOCAL_HTTPS_BIND:18443:8443"
  gateway:
    image: nginx:stable
    network_mode: service:api
    depends_on: [api]
    entrypoint: [nginx, -c, /local-https/nginx.conf, -g, 'daemon off;']
    volumes:
      - "$tmp/https:/local-https:ro"
    read_only: true
    tmpfs: [/tmp]
    security_opt: [no-new-privileges:true]
    pids_limit: 64
    mem_limit: 128m
EOF
fi
compose up -d --wait --wait-timeout 90 db
compose exec -T -e PGUSER=armap -e PGDATABASE=armap_development db bash /repo/server/deploy/migrate.sh
compose exec -T db psql -X -U armap -d armap_development -v ON_ERROR_STOP=1 -v api="$LOCAL_API_PASSWORD" -v exchange="$LOCAL_EXCHANGE_PASSWORD" <<'SQL'
SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='local_api') AS create_api \gset
\if :create_api
CREATE ROLE local_api LOGIN PASSWORD :'api';
\endif
SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='local_exchange') AS create_exchange \gset
\if :create_exchange
CREATE ROLE local_exchange LOGIN PASSWORD :'exchange';
\endif
GRANT ar_map_api TO local_api;
GRANT ar_map_exchange TO local_exchange;
INSERT INTO ar_map.projects(id) VALUES('local-demo') ON CONFLICT DO NOTHING;
SQL
if [[ "$mode" == https-test || ( "$mode" == start && "$operator" == YES ) ]]; then
  compose exec -T db psql -X -U armap -d armap_development -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent)
VALUES('local-demo','synthetic-owner',false,true),('local-demo','synthetic-reader',false,true),('local-demo','synthetic-outsider',false,true) ON CONFLICT DO NOTHING;
SQL
fi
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
if [[ -n "$LOCAL_HTTPS_BIND" ]]; then
  compose up -d gateway
  url="https://$LOCAL_HTTPS_BIND:18443"
  ready=0
  for i in $(seq 1 20); do
    if curl --noproxy '*' --cacert "$tmp/https/ca.crt" -sS --max-time 3 -o /dev/null "$url/healthz"; then ready=1; break; fi
    sleep 1
  done
  [[ "$ready" == 1 ]]
  code="$(curl --noproxy '*' --cacert "$tmp/https/ca.crt" -sS --max-time 5 -o "$tmp/response" -w '%{http_code}' -H 'Content-Type: application/json' -d '{}' "$url/v1/spaces")"
  [[ "$code" == 401 ]] && grep -q '"AUTH_REQUIRED"' "$tmp/response"
  for route in /healthz /readyz /metrics /v1/session/exchange; do
    [[ "$(curl --noproxy '*' --cacert "$tmp/https/ca.crt" -sS --max-time 5 -o /dev/null -w '%{http_code}' "$url$route")" == 404 ]]
  done
  if curl --noproxy '*' -sS --max-time 5 -o /dev/null "$url/healthz"; then exit 1; fi
  echo LOCAL_HTTPS_AUTH_BOUNDARY_OK
  if [[ "$mode" == https-test ]]; then
    # Host-side test runner uses docker exec to reach the private identity
    # loopback. The signing key stays on the disposable host.
    node infra/local/auth-map.test.mjs "$project" "$tmp/test-signer.pem" "$tmp/https/ca.crt" publish "$tmp/map-proof.json"
    # Recreate every container, retaining only the named DB volume and
    # synthetic configuration. The gateway must bind to the new API namespace.
    compose down --remove-orphans
    compose up -d --wait --wait-timeout 90 db
    compose up -d --no-build api identity
    for service in api identity; do
      port=8080; [[ "$service" != identity ]] || port=8081
      ready=0
      for i in $(seq 1 30); do
        if compose exec -T "$service" node -e 'fetch("http://127.0.0.1:"+process.argv[1]+"/readyz",{signal:AbortSignal.timeout(2000)}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))' "$port"; then ready=1; break; fi
        sleep 2
      done
      [[ "$ready" == 1 ]]
    done
    compose up -d gateway
    ready=0
    for i in $(seq 1 20); do
      if [[ "$(curl --noproxy '*' --cacert "$tmp/https/ca.crt" -sS --max-time 3 -o /dev/null -w '%{http_code}' "$url/healthz" || true)" == 404 ]]; then ready=1; break; fi
      sleep 1
    done
    [[ "$ready" == 1 ]]
    node infra/local/auth-map.test.mjs "$project" "$tmp/test-signer.pem" "$tmp/https/ca.crt" restore "$tmp/map-proof.json"
    rm -f "$tmp/map-proof.json"
  fi
  if [[ "$mode" == start ]]; then printf 'Map API: %s\nCA: %s\n' "$url" "$tmp/https/ca.crt"; fi
fi
if [[ "$mode" == restart-test ]]; then
  # Test persistence with a synthetic project row, not a real private map.
  compose exec -T db psql -X -U armap -d armap_development -v ON_ERROR_STOP=1 -c "INSERT INTO ar_map.projects(id) VALUES('local-restart-proof')"
  compose down --remove-orphans
  compose up -d --wait --wait-timeout 90 db
  [[ "$(compose exec -T db psql -X -U armap -d armap_development -Atc "SELECT count(*) FROM ar_map.projects WHERE id='local-restart-proof'")" == 1 ]]
  compose up -d --no-build api identity
  for service in api identity; do
    port=8080; [[ "$service" != identity ]] || port=8081
    ready=0
    for i in $(seq 1 30); do
      if compose exec -T "$service" node -e 'fetch("http://127.0.0.1:"+process.argv[1]+"/readyz",{signal:AbortSignal.timeout(2000)}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))' "$port"; then ready=1; break; fi
      sleep 2
    done
    [[ "$ready" == 1 ]]
  done
  echo LOCAL_VOLUME_RESTART_OK
fi
if [[ "$mode" == start && -z "$LOCAL_HTTPS_BIND" ]]; then echo LOCAL_SYNTHETIC_RUNNING_NO_HOST_PORTS; fi
