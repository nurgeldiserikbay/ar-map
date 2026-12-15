#!/bin/bash
# Native tracker replays over several noise seeds (a single synthetic run per scene is too chaotic for A/B: small rule
# changes move one seed by centimetres either way). Exports the frames once (ARFR2 with the synthetic IMU) into a cache
# directory, then prints per scene the p95 position error and coverage of every seed and their mean, plus the mean
# over everything.
#
#   core/tools/replay_seeds.sh BUILD_DIR [--no-imu] [--seeds "1 2 3"] [--scenes "walk-1m ..."] [--cache DIR]
#
# BUILD_DIR holds tracker_replay (cmake --build ... --target tracker_replay). Needs prototypes/visual-tracking
# installed (npm ci). Exporting takes ~1 min per scene and seed; four run in parallel.
set -euo pipefail
B=$1; shift
OPT=""; SEEDS="1 2 3"; SCENES="walk-1m walk-3m interruption room-loop moved-marker fast-turn occlusion room-scan"
CACHE=${TMPDIR:-/tmp}/ar-map-replay-seeds
while [ $# -gt 0 ]; do
  case $1 in
    --no-imu) OPT=--no-imu ;;
    --seeds) SEEDS=$2; shift ;;
    --scenes) SCENES=$2; shift ;;
    --cache) CACHE=$2; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$CACHE"
for s in $SCENES; do for k in $SEEDS; do
  [ -s "$CACHE/$s-s$k.arfr" ] || echo "$s $k"
done; done | xargs -r -P 4 -n 2 sh -c "cd '$ROOT/prototypes/visual-tracking' && npx tsx bench/export-frames.ts --scenario \$0 --seed \$1 --imu --out '$CACHE/'\$0-s\$1.arfr > /dev/null"
for s in $SCENES; do
  for k in $SEEDS; do
    ( echo "$s $k $("$B/tracker_replay" "$CACHE/$s-s$k.arfr" $OPT | grep -E '^ *native  posed' | sed -E 's/.*\(([0-9.]+)%\).*p95 ([0-9.]+) cm.*/\1 \2/')" ) &
  done
  wait
done | sort -k1,1 -k2,2n | awk '{k=$1; if (!(k in n)) o[++m]=k; p[k]=p[k] sprintf(" %6.2f",$4); c[k]=c[k] sprintf(" %3.0f%%",$3); s[k]+=$4; n[k]++; T+=$4; N++}
  END {for (i=1;i<=m;i++) {k=o[i]; printf "%-13s p95 cm%s | posed%s | mean %.2f cm\n", k, p[k], c[k], s[k]/n[k]}; printf "all: mean p95 %.2f cm over %d runs\n", T/N, N}'
