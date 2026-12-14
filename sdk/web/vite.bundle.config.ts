import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { arucoCompat } from '../../prototypes/marker-core/vite-plugin.ts';

// Library build of bundle/index.ts → dist/ar-map-web.js (+ worker chunk, ar_map_core.wasm),
// and dist/world-tracking.js: the tracking-state helpers alone, so a game can use them in
// code that is always loaded without pulling in the whole SDK; likewise dist/light.js
// (light estimate, SH, shadows) and dist/hand-occlusion.js.
// The C++ core must be built first (bindings/web: npm run build:wasm).
export default defineConfig({
  base: './',
  plugins: [arucoCompat()],
  worker: { format: 'es', plugins: () => [arucoCompat()] },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    minify: true,
    assetsInlineLimit: 0,
    lib: {
      entry: {
        'ar-map-web': fileURLToPath(new URL('./bundle/index.ts', import.meta.url)),
        'world-tracking': fileURLToPath(new URL('./src/world-tracking.ts', import.meta.url)),
        light: fileURLToPath(new URL('./bundle/light.ts', import.meta.url)),
        'hand-occlusion': fileURLToPath(new URL('./bundle/hand-occlusion.ts', import.meta.url)),
      },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
  },
});
