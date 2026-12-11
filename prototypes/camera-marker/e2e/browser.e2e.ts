/**
 * End-to-end in headless Chromium with a fake camera: page → getUserMedia →
 * worker detector → pipeline → overlay → bench records. Not a device test:
 * it proves the browser plumbing (permissions, worker bundle, ImageBitmap
 * transfer, focal auto-calibration, export) works on the production build.
 *
 * Run: npm run build && npm run e2e   (needs Playwright + Chromium).
 */
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { preview, type PreviewServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseJsonl } from '../../../bench/src/validate.ts';
import { FAKE, trueDistances, trueHfovDeg, writeY4m } from './fake-camera.ts';

// Playwright is not a declared dependency (CI installs it ad hoc; the dev container has it globally): typed loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PW = { chromium: { launch(o: { args: string[] }): Promise<any> } };
function loadPlaywright(): PW {
  const req = createRequire(import.meta.url);
  try {
    return req('playwright') as PW;
  } catch {
    return req(join(execSync('npm root -g').toString().trim(), 'playwright')) as PW;
  }
}

const OUT = join(import.meta.dirname, '.out');
const Y4M = join(OUT, 'marker.y4m');
let server: PreviewServer;
let url = '';

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  writeY4m(Y4M);
  server = await preview({ root: join(import.meta.dirname, '..'), preview: { port: 0, strictPort: false, host: '127.0.0.1' }, logLevel: 'warn' });
  const addr = server.httpServer.address();
  url = `http://localhost:${typeof addr === 'object' && addr ? addr.port : 4173}/`;
}, 60_000);

afterAll(async () => {
  await server?.close();
});

describe('camera-marker in Chromium with a fake camera', () => {
  it('detects the marker, calibrates focal length, measures distance and exports valid records', async () => {
    const { chromium } = loadPlaywright();
    const browser = await chromium.launch({
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 412, height: 860 }, acceptDownloads: true });
      const errors: string[] = [];
      page.on('pageerror', (e: unknown) => errors.push(String(e)));
      page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push(m.text()));
      await page.goto(url);
      await page.fill('#markerId', String(FAKE.markerId));
      await page.fill('#markerCm', String(FAKE.sizeM * 100));
      await page.click('#start');
      // Gravity as an accelerometer would report it for the clip's mean camera pitch (phone in portrait).
      await page.evaluate(() => {
        const th = Math.atan2(1.0, 0.6);
        setInterval(() => window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: 0, y: 9.81 * Math.cos(th), z: 9.81 * Math.sin(th) } })), 20);
      });
      await page.waitForFunction(() => /seen (\d+)/.exec(document.getElementById('status')?.textContent ?? '')?.[1] && Number(/seen (\d+)/.exec(document.getElementById('status')!.textContent!)![1]) >= 40, null, { timeout: 30_000 });
      const status = (await page.textContent('#status')) ?? '';
      const fov = Number(/focal: ([\d.]+)°/.exec(status)?.[1]);
      expect(status).toMatch(/gravity: steady/);
      expect(Math.abs(fov - trueHfovDeg())).toBeLessThan(1.5);

      await page.fill('#distCm', '119');
      await page.fill('#holdFrames', '20');
      await page.click('#hold');
      await page.waitForFunction(() => /range: \d+\/\d+/.test(document.getElementById('log')?.textContent ?? ''), null, { timeout: 30_000 });
      await page.click('#stop');

      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
      const text = await (await download.createReadStream()).toArray().then((c: unknown[]) => Buffer.concat(c as Buffer[]).toString('utf8'));
      const recs = parseJsonl(text);
      const range = recs.find((r) => r.kind === 'marker-range');
      expect(range).toBeTruthy();
      if (range?.kind !== 'marker-range') return;
      expect(range.detectedFrames).toBe(range.frames);
      const d = trueDistances();
      const lo = Math.min(...d);
      const hi = Math.max(...d);
      expect(range.distanceEstP50M!).toBeGreaterThan(lo * 0.97);
      expect(range.distanceEstP50M!).toBeLessThan(hi * 1.03);
      expect(recs.some((r) => r.kind === 'run' && r.method === 'marker-camera-only')).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 90_000);
});
