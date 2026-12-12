#!/usr/bin/env bash
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
staging_only
lock_operations
[[ "${AR_MAP_INGRESS_DRAINED:-}" == YES ]] || die 'DRAIN_INGRESS_FIRST'
[[ "${AR_MAP_RELEASE_APPROVED:-}" == YES ]] || die 'REVIEW_EXACT_IMAGE_AND_CI_FIRST'
[[ $# == 1 ]] || die 'PASS_APPROVED_NEW_IMAGE_DIGEST'
export COMPOSE_DISABLE_ENV_FILE=1
# Prevent ambient compose overrides of the project or configuration.
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
compose(){ docker compose --project-name armap-staging -f "$repo_root/infra/staging/compose.yaml" "$@"; }
old="${AR_MAP_IMAGE:?set current approved image digest}"
new="$1"
node "$repo_root/infra/staging/check.mjs"
AR_MAP_IMAGE="$new" node "$repo_root/infra/staging/check.mjs"
[[ "$old" != "$new" ]] || die 'IMAGE_ALREADY_SELECTED'
# Verify current services are running the old configured image.
for service in api identity; do
  cid="$(compose ps -q "$service")"
  [[ -n "$cid" && "$cid" != *$'\n'* ]] || die 'EXACTLY_ONE_RUNNING_REPLICA_REQUIRED'
  [[ "$(docker inspect --format '{{.Config.Image}} {{.State.Running}}' "$cid")" == "$old true" ]] || die 'CURRENT_IMAGE_MISMATCH'
done
bash "$repo_root/infra/staging/smoke.sh"
docker pull "$new" >/dev/null
schema(){
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 --memory 128m --pids-limit 32 --entrypoint node "$1" --input-type=module -e 'import {SCHEMA_VERSION} from "/app/server/src/readiness.mjs";if(!Number.isSafeInteger(SCHEMA_VERSION)||SCHEMA_VERSION<1)process.exit(1);console.log(SCHEMA_VERSION)'
}
old_schema="$(schema "$old")"
new_schema="$(schema "$new")"
[[ "$old_schema" =~ ^[1-9][0-9]*$ && "$old_schema" == "$new_schema" ]] || die 'SCHEMA_CHANGE_REQUIRES_MANUAL_MIGRATION'
# No database schema changes, no automatic restores or image cleanup.
# The old image remains locally available; same version is necessary, not sufficient
# for compatibility. Operator must review data semantics and config compatibility.
export AR_MAP_IMAGE="$new"
if bash "$repo_root/infra/staging/start.sh" && bash "$repo_root/infra/staging/smoke.sh"; then
  printf '%s\n' "$new" > "$AR_MAP_OPS_DIR/release-image.tmp"
  mv -T "$AR_MAP_OPS_DIR/release-image.tmp" "$AR_MAP_OPS_DIR/release-image"
  echo 'STAGING_RELEASE_HEALTHY_KEEP_INGRESS_DRAINED_UNTIL_ACCEPTED'
  exit 0
fi
echo 'STAGING_RELEASE_FAILED_ATTEMPTING_IMAGE_ROLLBACK' >&2
export AR_MAP_IMAGE="$old"
if bash "$repo_root/infra/staging/start.sh" && bash "$repo_root/infra/staging/smoke.sh"; then
  echo 'ROLLBACK_HEALTHY_KEEP_INGRESS_DRAINED' >&2
  exit 2
fi
echo 'ROLLBACK_FAILED_KEEP_INGRESS_DRAINED' >&2
exit 3
