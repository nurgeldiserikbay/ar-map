import basicSsl from '@vitejs/plugin-basic-ssl';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { arucoCompat } from '../marker-core/vite-plugin.ts';

// getUserMedia needs a secure context: `npm run dev` + `adb reverse tcp:5175 tcp:5175`
// (http://localhost:5175), or `npm run dev:https` on the LAN (self-signed certificate).
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [arucoCompat(), ...(mode === 'https' ? [basicSsl()] : [])],
  optimizeDeps: { exclude: ['js-aruco2'] },
  worker: { format: 'es', plugins: () => [arucoCompat()] },
  server: { port: 5175, fs: { allow: ['..', '../../bench', '../marker-core'] } },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 800,
    // Pages: the phone demo (index.html), the device test bench (lab.html) and the synthetic demo without a phone (demo.html).
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), lab: fileURLToPath(new URL('./lab.html', import.meta.url)), demo: fileURLToPath(new URL('./demo.html', import.meta.url)) } },
  },
}));
