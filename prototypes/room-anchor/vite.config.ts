import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';
import { arucoCompat } from '../marker-core/vite-plugin.ts';

// WebXR requires a secure context. Two options for a phone:
//  1. `npm run dev` + `adb reverse tcp:5173 tcp:5173`, open http://localhost:5173 (localhost is secure).
//  2. `npm run dev:https` and open https://<lan-ip>:5173 (self-signed certificate warning).
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [arucoCompat(), ...(mode === 'https' ? [basicSsl()] : [])],
  optimizeDeps: { exclude: ['js-aruco2'] },
  worker: { format: 'es', plugins: () => [arucoCompat()] },
  server: { fs: { allow: ['..', '../../bench', '../marker-core'] } },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 800 },
}));
