import basicSsl from '@vitejs/plugin-basic-ssl';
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
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 800 },
}));
