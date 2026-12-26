#!/usr/bin/env bash
# Static test build of all prototypes into one folder (default prototypes/web/dist):
#   /index.html, /room-anchor/, /camera-marker/, /visual-tracking/, /core-wasm/
# /core-wasm/ needs the WASM build of core/ (bindings/web/gen); without it, emsdk must be active.
# Every prototype uses relative paths (vite base './'), so the folder can be served from any sub-path.
# Source maps are removed: a public test site must not ship the original sources.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
out="${1:-$root/prototypes/web/dist}"
rm -rf "$out"
mkdir -p "$out"
# Build id baked into the lab page and served as visual-tracking/version.json: the page reloads
# itself when the site has a newer build (visual-tracking/src/build-check.ts).
build_id="$(git -C "$root" rev-parse --short HEAD 2>/dev/null || echo unknown)-$(date -u +%Y%m%d%H%M%S)"
export VITE_ARMAP_BUILD="$build_id"
for p in room-anchor camera-marker visual-tracking; do
  (cd "$root/prototypes/$p" && npm run build --silent)
  cp -r "$root/prototypes/$p/dist" "$out/$p"
done
[ -f "$root/bindings/web/gen/ar_map_core.wasm" ] || "$root/bindings/web/scripts/build-wasm.sh"
(cd "$root/bindings/web" && npm run build --silent)
cp -r "$root/bindings/web/dist" "$out/core-wasm"
rev="$(git -C "$root" rev-parse --short HEAD 2>/dev/null || echo unknown)"
sed "s#<span id=\"build\">dev</span>#<span id=\"build\">${rev} · $(date -u +%Y-%m-%dT%H:%MZ)</span>#" "$root/prototypes/web/index.html" > "$out/index.html"
printf '{"build":"%s"}\n' "$build_id" > "$out/visual-tracking/version.json"
# Pages headers: pages and the build id are always checked with the site (no stale lab tab).
cat > "$out/_headers" <<'EOF2'
/*.html
  Cache-Control: no-cache
/visual-tracking/
  Cache-Control: no-cache
/visual-tracking/version.json
  Cache-Control: no-store
EOF2
find "$out" -name '*.map' -delete
find "$out" -name '*.js' -exec sed -i 's#//\# sourceMappingURL=.*$##' {} +
echo "web build: $out ($(du -sh "$out" | cut -f1))"
