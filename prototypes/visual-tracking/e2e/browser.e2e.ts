/**
 * End-to-end in headless Chromium with a fake camera: page → getUserMedia →
 * tracking worker (marker + VO) → overlay → session log export. Not a device
 * test: it proves the browser plumbing (worker bundle with js-aruco2, frame
 * transfer, dropping when busy, export) on the production build.
 *
 * Run: npm run build && npm run e2e   (needs Playwright + Chromium).
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { preview, type PreviewServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MARKER_ID, MARKER_SIZE_M } from '../sim/scenarios.ts';
import { FAKE, writeY4m } from './fake-camera.ts';
import { decodeRecording } from '../src/recording.ts';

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
const Y4M = join(OUT, 'walk.y4m');
let server: PreviewServer;
let url = '';

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  writeY4m(Y4M);
  server = await preview({ root: join(import.meta.dirname, '..'), preview: { port: 0, strictPort: false, host: '127.0.0.1' }, logLevel: 'warn' });
  const addr = server.httpServer.address();
  url = `http://localhost:${typeof addr === 'object' && addr ? addr.port : 4173}/`;
}, 120_000);

afterAll(async () => {
  await server?.close();
});

describe('visual-tracking in Chromium with a fake camera', () => {
  it('initialises on the marker, tracks from the map after the marker leaves, exports the session log', async () => {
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
      await page.fill('#markerId', String(MARKER_ID));
      await page.fill('#markerCm', String(MARKER_SIZE_M * 100));
      await page.selectOption('#width', '640');
      await page.fill('#hfov', String(FAKE.hfovDeg));
      await page.selectOption('#detectEvery', '1');
      await page.click('#start');
      await page.waitForFunction(() => /маркер \+ карта/.test(document.getElementById('status')?.textContent ?? ''), null, { timeout: 60_000 });
      await page.waitForFunction(() => /карта \(без маркера\)/.test(document.getElementById('status')?.textContent ?? ''), null, { timeout: 90_000 });
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#saveLog')]);
      const text = await (await download.createReadStream()).toArray().then((c: unknown[]) => Buffer.concat(c as Buffer[]).toString('utf8'));
      const log = JSON.parse(text) as { format: string; frames: { source: string | null; pose: unknown }[]; intrinsics: { source: string }; localBa: { impl: string; runs: number } | null; vision: string | null };
      expect(log.format).toBe('ar-map/p0-07-session');
      expect(log.intrinsics.source).toBe('fixed');
      expect(log.frames.some((f) => f.source === 'map' && f.pose)).toBe(true);
      // The worker loaded the C++ core as WebAssembly: the local BA runs there (this short clip may not trigger a BA window).
      expect(log.localBa?.impl).toBe('wasm');
      // KLT, templates, detector and PnP refine run in the same C++ core (640×480 fits the workspace).
      expect(log.vision).toBe('wasm');
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 180_000);

  it('device lab: room test builds the room plan and puts its numbers in the report', async () => {
    const { chromium } = loadPlaywright();
    const browser = await chromium.launch({
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 412, height: 860 }, acceptDownloads: true });
      const errors: string[] = [];
      page.on('pageerror', (e: unknown) => errors.push(String(e)));
      page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push(m.text()));
      await page.goto(url + 'lab.html');
      await page.selectOption('#profile', 'desktop');
      await page.selectOption('#test', 'room');
      await page.fill('#markerId', String(MARKER_ID));
      await page.fill('#markerCm', String(MARKER_SIZE_M * 100));
      await page.fill('#hfov', String(FAKE.hfovDeg));
      await page.fill('#roomTape', '6.00 × 7.00 × 2.60');
      await page.click('#start');
      await page.waitForFunction(() => /карта \d{2,}/.test(document.getElementById('hud')?.textContent ?? ''), null, { timeout: 90_000 });
      // The map grows while the clip plays: ask for the room until enough reliable points are in it.
      const ready = async () => /комната: стен.*точек ([2-9]\d|\d{3,}),/.test((await page.textContent('#log')) ?? '');
      for (let i = 0; i < 40 && !(await ready()); i++) {
        await page.click('#room');
        await page.waitForTimeout(1000);
      }
      expect(await ready()).toBe(true);
      expect(await page.isVisible('#plan')).toBe(true);
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#report')]);
      const text = await (await download.createReadStream()).toArray().then((c: unknown[]) => Buffer.concat(c as Buffer[]).toString('utf8'));
      const rep = JSON.parse(text) as { synthetic: boolean; summary: { grabMsP95: number; grab: { mode: string; workerReadMsP50: number | null }; markers: { configured: number; ids: Record<string, number> } }; room: { tape: string; scans: { summary: { points: { used: number }; floorY: number | null } }[] } | null };
      expect(rep.synthetic).toBe(false);
      expect(rep.summary.markers.configured).toBeGreaterThan(0);
      expect(rep.summary.grabMsP95).toBeGreaterThan(0);
      // Default grab: downscaled ImageBitmap read in the worker.
      expect(rep.summary.grab.mode).toBe('bitmap');
      expect(rep.summary.grab.workerReadMsP50).not.toBeNull();
      expect(rep.room?.tape).toBe('6.00 × 7.00 × 2.60');
      const scan = rep.room!.scans.at(-1)!.summary;
      expect(scan.points.used).toBeGreaterThan(20);
      expect(Math.abs(scan.floorY ?? 0)).toBeLessThan(0.05);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 180_000);

  it('device lab: a wrong marker id is named on screen and counted in the report', async () => {
    const { chromium } = loadPlaywright();
    const browser = await chromium.launch({
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 412, height: 860 }, acceptDownloads: true });
      const errors: string[] = [];
      page.on('pageerror', (e: unknown) => errors.push(String(e)));
      page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push(m.text()));
      // The old main-thread grab stays available (?grab=canvas) and is covered here.
      await page.goto(url + 'lab.html?grab=canvas');
      await page.selectOption('#profile', 'desktop');
      const wrongId = (MARKER_ID + 1) % 250;
      await page.fill('#markerId', String(wrongId));
      await page.fill('#markerCm', String(MARKER_SIZE_M * 100));
      await page.fill('#hfov', String(FAKE.hfovDeg));
      await page.click('#start');
      await page.waitForFunction((id: number) => (document.getElementById('hint')?.textContent ?? '').includes(`другая метка (номер ${id})`), MARKER_ID, { timeout: 60_000 });
      expect(await page.textContent('#hud')).toMatch(/ожидание маркера/);
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#report')]);
      const text = await (await download.createReadStream()).toArray().then((c: unknown[]) => Buffer.concat(c as Buffer[]).toString('utf8'));
      const rep = JSON.parse(text) as { summary: { coverage: number; grab: { mode: string }; markers: { detectorRuns: number; anyMarker: number; configured: number; ids: Record<string, number> } } };
      expect(rep.summary.coverage).toBe(0);
      expect(rep.summary.grab.mode).toBe('canvas');
      expect(rep.summary.markers.configured).toBe(0);
      expect(rep.summary.markers.anyMarker).toBeGreaterThan(0);
      expect(rep.summary.markers.ids[String(MARKER_ID)]).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 180_000);

  it('device lab: the grey-frame recording is saved locally and replays through the worker code', async () => {
    const { chromium } = loadPlaywright();
    const browser = await chromium.launch({
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 412, height: 860 }, acceptDownloads: true });
      const errors: string[] = [];
      page.on('pageerror', (e: unknown) => errors.push(String(e)));
      await page.goto(url + 'lab.html');
      await page.selectOption('#profile', 'desktop');
      await page.fill('#markerId', String(MARKER_ID));
      await page.fill('#markerCm', String(MARKER_SIZE_M * 100));
      await page.fill('#hfov', String(FAKE.hfovDeg));
      await page.check('#recFrames');
      await page.click('#start');
      await page.waitForFunction(() => /трекинг/.test(document.getElementById('hud')?.textContent ?? ''), null, { timeout: 60_000 });
      await page.waitForTimeout(3000);
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#stop')]);
      expect(download.suggestedFilename()).toMatch(/^armap-lab-.*\.vtrec$/);
      const file = join(OUT, 'lab.vtrec');
      await download.saveAs(file);
      const rec = decodeRecording(new Uint8Array(readFileSync(file)));
      expect(rec.header.frames.length).toBeGreaterThan(20);
      expect(rec.header.frameImu?.length).toBe(rec.header.frames.length);
      expect(rec.header.levels?.length).toBe(rec.header.frames.length);
      expect(rec.header.start?.cfg).toBeTruthy();
      const out = JSON.parse(execSync(`npx tsx bench/replay.ts ${file} --json`, { cwd: join(import.meta.dirname, '..') }).toString()) as { mode: string; states: { tracking: number } };
      expect(out.mode).toMatch(/^lab/);
      expect(out.states.tracking).toBeGreaterThan(10);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 180_000);
});
