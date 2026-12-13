/**
 * The built bundle (dist/) in headless Chromium with a fake camera: a plain
 * page imports dist/ar-map-web.js as a game would, starts the VO runtime on
 * the synthetic marker video, feeds MarkerSpatialSession with voFrameSample
 * and converts the camera pose to engine axes. Proves the packaging (worker
 * chunk, inlined C++ core, js-aruco2) and the runtime API, not device quality.
 *
 * Run: npm run build:bundle && npm run e2e   (needs Playwright; Chrome or Playwright's Chromium).
 */
import { execSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAKE, writeY4m } from '../../../prototypes/visual-tracking/e2e/fake-camera.ts';
import { MARKER_ID, MARKER_SIZE_M } from '../../../prototypes/visual-tracking/sim/scenarios.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PW = { chromium: { launch(o: { args: string[]; executablePath?: string }): Promise<any> } };
function loadPlaywright(): PW {
  const req = createRequire(import.meta.url);
  try {
    return req('playwright') as PW;
  } catch {
    return req(join(execSync('npm root -g').toString().trim(), 'playwright')) as PW;
  }
}

const ROOT = join(import.meta.dirname, '..');
const OUT = join(import.meta.dirname, '.out');
const Y4M = join(OUT, 'walk.y4m');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.map': 'application/json', '.json': 'application/json' };
let server: Server;
let base = '';

beforeAll(async () => {
  if (!existsSync(join(ROOT, 'dist/ar-map-web.js'))) throw new Error('build the bundle first: npm run build:bundle');
  mkdirSync(OUT, { recursive: true });
  writeY4m(Y4M);
  server = createServer((req, res) => {
    const p = normalize(join(ROOT, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)));
    if (!p.startsWith(ROOT) || !existsSync(p)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' });
    createReadStream(p).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  base = `http://localhost:${typeof a === 'object' && a ? a.port : 0}`;
}, 120_000);

afterAll(async () => {
  await new Promise((r) => server?.close(r));
});

describe('ar-map-web bundle in Chromium with a fake camera', () => {
  it('tracks from the marker, then from the map, and drives the SDK session', async () => {
    const { chromium } = loadPlaywright();
    const executablePath = process.env.CHROME_PATH ?? (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
    const browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`],
    });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e: unknown) => errors.push(String(e)));
      page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push(m.text()));
      await page.goto(`${base}/e2e/bundle.html?id=${MARKER_ID}&size=${MARKER_SIZE_M}&hfov=${FAKE.hfovDeg}`);
      await page.waitForFunction(() => (window as unknown as { result?: { sources: Record<string, number> } }).result?.sources?.map > 0, null, { timeout: 120_000 });
      const r = await page.evaluate(async () => {
        const w = window as unknown as {
          result: Record<string, unknown>;
          tracking: { stats(): unknown; stop(): void; roomGeometry(): Promise<{ floor: { y: number } | null; points: { used: number } } | null> };
        };
        const g = await w.tracking.roomGeometry();
        const stats = w.tracking.stats();
        w.tracking.stop();
        return { ...w.result, stats, geometry: g ? { floorY: g.floor?.y ?? null, points: g.points.used } : null };
      });
      console.log(JSON.stringify(r));
      const res = r as {
        frames: number;
        states: Record<string, number>;
        sources: Record<string, number>;
        poses: number;
        enginePoses: number;
        sessionStates: string[];
        core: { ba: string; vision: string };
        markerSvg: number;
        stats: { done: number; workerMsP95: number };
        errors: string[];
        geometry: { floorY: number | null; points: number } | null;
      };
      expect(res.states.tracking).toBeGreaterThan(0);
      expect(res.sources.marker ?? res.sources['marker+map']).toBeGreaterThan(0);
      expect(res.sources.map).toBeGreaterThan(0);
      expect(res.poses).toBeGreaterThan(0);
      expect(res.enginePoses).toBeGreaterThan(0);
      expect(res.sessionStates).toContain('tracking');
      expect(res.core).toEqual({ ba: 'wasm', vision: 'wasm' });
      expect(res.markerSvg).toBeGreaterThan(100);
      expect(res.stats.done).toBe(res.frames);
      expect(res.errors).toEqual([]);
      // Room geometry from the worker's map: the floor (the marker lies on it) at y ≈ 0.
      expect(res.geometry!.points).toBeGreaterThan(20);
      expect(Math.abs(res.geometry!.floorY!)).toBeLessThan(0.03);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 240_000);
});
