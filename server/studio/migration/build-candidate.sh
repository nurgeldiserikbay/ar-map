#!/usr/bin/env bash
set -euo pipefail
# Assemble candidate 022 only into a NEW scratch directory; never edit tracked SQL.
[[ $# == 1 && ! -e "$1" ]] || { echo 'New output file required' >&2; exit 1; }
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../db" && pwd)"
out="$1"
umask 077
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
printf 'BEGIN;\n-- Studio additive candidate; no runtime grants, no readiness bump.\n' >"$tmp"
for name in 022_studio_foundation studio_task_operations studio_task_read studio_review_payload studio_workers; do
 f="$root/$name.sql"
 [[ "$(head -n1 "$f")" == 'BEGIN;' && "$(tail -n1 "$f")" == 'COMMIT;' ]] || exit 1
 printf '\n-- Source: %s.sql\n' "$name" >>"$tmp"
 sed '1d;$d' "$f" >>"$tmp"
done
printf 'COMMIT;\n' >>"$tmp"
# noclobber prevents replacing existing output even if created concurrently.
(set -o noclobber; cat "$tmp" >"$out")
