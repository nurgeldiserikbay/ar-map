# Sourced by trusted operator scripts. Linux/GNU utilities required.
set -euo pipefail
umask 077
ops_root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$ops_root/../.." && pwd)"
die(){ printf '%s\n' "$1" >&2; exit 1; }
private_dir(){
  local d="$1"
  [[ "$d" == /* && -d "$d" && ! -L "$d" && "$(realpath -e -- "$d")" == "$d" ]] || die 'PRIVATE_DIRECTORY_REQUIRED'
  [[ "$(stat -c '%a:%u' -- "$d")" == "700:$(id -u)" ]] || die 'PRIVATE_DIRECTORY_MODE_OR_OWNER'
}
lock_operations(){
  private_dir "${AR_MAP_OPS_DIR:?set private operator state directory}"
  exec 9>"$AR_MAP_OPS_DIR/operations.lock"
  flock -n 9 || die 'OPERATION_ALREADY_RUNNING'
}
staging_only(){ [[ "${AR_MAP_ENV:-}" == staging ]] || die 'STAGING_ONLY'; }
