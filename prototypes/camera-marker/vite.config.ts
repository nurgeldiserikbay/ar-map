import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';
import { arucoCompat } from '../marker-core/vite-plugin.ts';

// getUserMedia and DeviceMotion need a secure context:
//  1. `npm run dev` + `adb reverse tcp:5174 tcp:5174`, open http://localhost:5174 (localhost is secure);
//  2. `npm run dev:https` and open https://<lan-ip>:5174 (self-signed certificate warning).
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [arucoCompat(), ...(mode === 'https' ? [basicSsl()] : [])],
  optimizeDeps: { exclude: ['js-aruco2'] },
  worker: { format: 'es', plugins: () => [arucoCompat()] },
  server: { port: 5174, fs: { allow: ['..', '../../bench', '../marker-core', '../room-anchor'] } },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 800 },
}));
