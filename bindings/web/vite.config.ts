import { defineConfig } from 'vite';

// Static page, relative paths so it works under /core-wasm/ on the test site.
// The Emscripten loader uses new URL('ar_map_core.wasm', import.meta.url): Vite emits the .wasm as an asset.
export default defineConfig({
  base: './',
  server: { port: 5176, fs: { allow: ['..', '../../prototypes/marker-core', '../../tests/contracts'] } },
  build: { target: 'es2022', sourcemap: false },
});
