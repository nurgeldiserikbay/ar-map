# Source only within the disposable staging CI scenario.
# Use actual operator scripts without Compose overlays. The test CA is baked
# into disposable derivative images, not into the production candidate.
compose down --volumes --remove-orphans
for net in armap-staging_api_net armap-staging_identity_net; do
  docker network disconnect "$net" armap-ci-pg
  docker network rm "$net"
done
mkdir "$tmp/release-build" "$tmp/ops"
chmod 700 "$tmp/ops"
cp "$tmp/ca.crt" "$tmp/release-build/ca.crt"
cat > "$tmp/release-build/Dockerfile" <<'EOF'
FROM armap:staging
COPY ca.crt /app/ci-db-ca.crt
ENV NODE_EXTRA_CA_CERTS=/app/ci-db-ca.crt
ARG CI_REV
LABEL ci.armap.revision=$CI_REV
EOF
publish(){
  local tag="$1"
  docker push "localhost:15000/armap:$tag" >&2
  docker image inspect "localhost:15000/armap:$tag" --format '{{range .RepoDigests}}{{println .}}{{end}}' | grep '^localhost:15000/armap@sha256:' | head -n1
}
for rev in old good; do
  docker build --build-arg "CI_REV=$rev" -t "localhost:15000/armap:$rev" "$tmp/release-build"
done
old="$(publish old)"
good="$(publish good)"
# Deliberately broken API only; readiness module/schema remains unchanged.
printf 'process.exit(1);\n' > "$tmp/release-build/fail.mjs"
cat >> "$tmp/release-build/Dockerfile" <<'EOF'
COPY fail.mjs /app/server/src/main.mjs
EOF
docker build --build-arg CI_REV=bad -t localhost:15000/armap:bad "$tmp/release-build"
bad="$(publish bad)"
export AR_MAP_IMAGE="$old" AR_MAP_OPS_DIR="$tmp/ops"
export AR_MAP_INGRESS_DRAINED=YES AR_MAP_RELEASE_APPROVED=YES
compose(){ docker compose --project-name armap-staging -f infra/staging/compose.yaml "$@"; }
# Let Compose own the normal networks, then attach the disposable TLS database.
compose create
for net in armap-staging_api_net armap-staging_identity_net; do
  docker network connect --alias db.armap.test "$net" armap-ci-pg
done
bash infra/staging/start.sh
bash infra/staging/smoke.sh
ledger_before="$(psql -X -Atc "SELECT md5(string_agg(version||':'||sha256,',' ORDER BY version)) FROM ar_map_deploy.migrations")"
bash infra/operations/release.sh "$good"
[[ "$(cat "$AR_MAP_OPS_DIR/release-image")" == "$good" ]]
export AR_MAP_IMAGE="$good"
status=0
bash infra/operations/release.sh "$bad" || status=$?
[[ "$status" == 2 ]] || { echo "Unexpected rollback status: $status"; exit 1; }
for service in api identity; do
  cid="$(compose ps -q "$service")"
  [[ "$(docker inspect --format '{{.Config.Image}} {{.State.Running}}' "$cid")" == "$good true" ]]
done
[[ "$(cat "$AR_MAP_OPS_DIR/release-image")" == "$good" ]]
[[ "$(psql -X -Atc "SELECT md5(string_agg(version||':'||sha256,',' ORDER BY version)) FROM ar_map_deploy.migrations")" == "$ledger_before" ]]
bash infra/staging/smoke.sh
echo RELEASE_ROLLBACK_RUNTIME_OK
# Detach DB before outer cleanup removes the Compose-owned networks.
for net in armap-staging_api_net armap-staging_identity_net; do
  docker network disconnect "$net" armap-ci-pg
done
