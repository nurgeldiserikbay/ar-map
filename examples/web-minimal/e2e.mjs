// Checks the example against the packed SDK as a game gets it: serves this folder (with
// node_modules/@ar-map/sdk-web installed from the tarball) and opens it in headless Chromium
// with a fake camera playing the synthetic marker walk (sdk/web/e2e/.out/walk.y4m, written by
// sdk/web's e2e). Passes when the page tracks and draws the cube, then hides it after camera frames stop.
// Usage: npm install --no-save <ar-map-sdk-web.tgz> && node e2e.mjs [walk.y4m]
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';

const here = new URL('.', import.meta.url).pathname;
const y4m = process.argv[2] ?? join(here, '../../sdk/web/e2e/.out/walk.y4m');
if (!existsSync(join(here, 'node_modules/@ar-map/sdk-web/package.json'))) throw new Error('install the SDK tarball first');
if (!existsSync(y4m)) throw new Error(`no fake camera video ${y4m} (run sdk/web's e2e first)`);
const req = createRequire(import.meta.url);
let pw;
try {
  pw = req('playwright');
} catch {
  pw = req(join(execSync('npm root -g').toString().trim(), 'playwright'));
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.map': 'application/json', '.json': 'application/json' };
const server = createServer((r, res) => {
  const p = normalize(join(here, decodeURIComponent(new URL(r.url ?? '/', 'http://x').pathname)));
  const f = p.endsWith('/') ? join(p, 'index.html') : p;
  if (!f.startsWith(here) || !existsSync(f)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' });
  createReadStream(f).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://localhost:${server.address().port}/?autostart&id=${process.env.MARKER_ID ?? 0}&size=${process.env.MARKER_SIZE ?? 0.15}${process.env.HFOV ? `&hfov=${process.env.HFOV}` : ''}`;
const executablePath = process.env.CHROME_PATH;
const browser = await pw.chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`],
});
let failed = false;
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(url);
  await page.waitForFunction(() => window.armap?.source === 'map' && window.armap.drawn > 10 &&
    ['tracking', 'limited'].includes(window.armap.freshState), null, { timeout: 120_000 });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  const s = await page.evaluate(() => window.armap);
  console.log(JSON.stringify(s));
  if (!['tracking', 'limited'].includes(s.state)) throw new Error(`session state ${s.state}`);
  // Pause while tracking is good, without sending a lost frame or stopping the runtime.
  // Wait and pause in the same browser turn to avoid a race with the next camera frame.
  await page.waitForFunction(() => {
    if (window.armap.state !== 'tracking' || window.armap.freshState !== 'tracking' ||
        window.armap.source !== 'map') return false;
    document.getElementById('video').pause();
    return true;
  }, null, { timeout: 120_000 });
  // Verify the installed package's public exports, not source imports.
  const profiles = await page.evaluate(async () => {
    const { DEVICE_PROFILES, profileById } = await import('@ar-map/sdk-web');
    return {
      ids: DEVICE_PROFILES.map(p => p.id),
      a51: profileById('galaxy-a51').id,
      redmi: profileById('redmi-note-13-pro-4g').id,
      fallback: profileById('unknown-model').id,
    };
  });
  if (!profiles.ids.includes('galaxy-a51') || !profiles.ids.includes('redmi-note-13-pro-4g') ||
      profiles.a51 !== 'galaxy-a51' || profiles.redmi !== 'redmi-note-13-pro-4g' ||
      profiles.fallback !== 'default') throw new Error(`device profile exports: ${JSON.stringify(profiles)}`);
  // The render loop must independently notice the absence of new samples.
  await page.waitForFunction(() => window.armap.freshState === 'lost', null, { timeout: 15_000 });
  const stopped = await page.evaluate(async () => {
    const drawn = window.armap.drawn;
    const frames = window.armap.frames;
    // Let the independent rendering loop run at least two more frames.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const canvas = document.getElementById('overlay');
    const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return { drawn, drawnAfter: window.armap.drawn, frames, framesAfter: window.armap.frames,
      visible: rgba.some((value, index) => index % 4 === 3 && value !== 0), state: window.armap.state, freshState: window.armap.freshState,
      errors: window.armap.errors };
  });
  if (stopped.drawn !== stopped.drawnAfter || stopped.frames !== stopped.framesAfter ||
      stopped.visible || stopped.freshState !== 'lost' || !['tracking', 'limited'].includes(stopped.state)) throw new Error(`stale content: ${JSON.stringify(stopped)}`);
  if (stopped.errors.length || errors.length) throw new Error(`errors: ${[...stopped.errors, ...errors].join('; ')}`);
  console.log('example OK, stale camera content hidden, device profiles exported');
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
