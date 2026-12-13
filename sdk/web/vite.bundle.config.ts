import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { arucoCompat } from '../../prototypes/marker-core/vite-plugin.ts';

// Library build of bundle/index.ts → dist/ar-map-web.js (+ worker chunk, ar_map_core.wasm).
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
    lib: { entry: fileURLToPath(new URL('./bundle/index.ts', import.meta.url)), formats: ['es'], fileName: () => 'ar-map-web.js' },
  },
});
