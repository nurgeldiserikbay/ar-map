#!/usr/bin/env bash
# Builds core/ to WebAssembly into bindings/web/gen/ (ar_map_core.mjs + ar_map_core.wasm).
# Needs Emscripten on PATH (source emsdk_env.sh). Version is pinned in CI: EMSDK_VERSION in
# .github/workflows/core-wasm.yml.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
build="${AR_WASM_BUILD_DIR:-$here/build-wasm}"
command -v emcmake >/dev/null || { echo "emcmake not found: install and activate emsdk (see bindings/web/README.md)" >&2; exit 1; }
emcmake cmake -S "$here" -B "$build" -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build "$build" --parallel
mkdir -p "$here/gen"
cp "$build/ar_map_core.mjs" "$build/ar_map_core.wasm" "$here/gen/"
cp "$here/src/ar_map_core.d.mts" "$here/gen/ar_map_core.d.mts"
echo "core wasm: $(wc -c < "$here/gen/ar_map_core.wasm") bytes wasm, $(wc -c < "$here/gen/ar_map_core.mjs") bytes js ($(emcc --version | head -1 | grep -o '[0-9]\+\.[0-9]\+\.[0-9]\+' | head -1))"
