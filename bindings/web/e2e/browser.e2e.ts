/**
 * The production build in headless Chromium: the page's CSP allows compiling the module,
 * the .wasm asset is found next to the bundle, and every check on the page passes.
 * Not a device test. Run: npm run build && npm run e2e (needs Playwright + Chromium).
 */
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { preview, type PreviewServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PW = { chromium: { launch(o?: object): Promise<any> } };
function loadPlaywright(): PW {
  const req = createRequire(import.meta.url);
  try {
    return req('playwright') as PW;
  } catch {
    return req(join(execSync('npm root -g').toString().trim(), 'playwright')) as PW;
  }
}

let server: PreviewServer;
let url = '';
beforeAll(async () => {
  server = await preview({ root: join(import.meta.dirname, '..'), preview: { port: 0, strictPort: false, host: '127.0.0.1' }, logLevel: 'warn' });
  const addr = server.httpServer.address();
  url = `http://localhost:${typeof addr === 'object' && addr ? addr.port : 4173}/`;
}, 120_000);
afterAll(async () => {
  await server?.close();
});

describe('core-wasm page in Chromium', () => {
  it('loads the WASM core under the page CSP and passes all checks', async () => {
    const { chromium } = loadPlaywright();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 412, height: 860 } });
      const errors: string[] = [];
      page.on('pageerror', (e: unknown) => errors.push(String(e)));
      page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push(m.text()));
      await page.goto(url);
      await page.waitForFunction(() => /✓|✗/.test(document.getElementById('summary')?.textContent ?? ''), null, { timeout: 60_000 });
      const summary: string = await page.textContent('#summary');
      const report = JSON.parse((await page.textContent('#report')) || 'null');
      console.log(summary);
      expect(errors).toEqual([]);
      expect(summary).toMatch(/✓ Ядро работает/);
      expect(report).toMatchObject({ kind: 'ar-map/core-wasm-check', ok: true, abi: 1 });
      expect(report.vectors.length).toBeGreaterThan(0);
    } finally {
      await browser.close();
    }
  });
});
