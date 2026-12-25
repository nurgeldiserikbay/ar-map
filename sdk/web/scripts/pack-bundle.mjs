// Finishes dist/ after `vite build` + `tsc -p tsconfig.bundle.json`: the type entry
// next to the bundle and BUILD.json (commit, sizes, whether the C++ core is inside).
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
writeFileSync(join(dist, 'ar-map-web.d.ts'), "export * from './types/sdk/web/bundle/index.js';\n");
writeFileSync(join(dist, 'world-tracking.d.ts'), "export * from './types/sdk/web/src/world-tracking.js';\n");
writeFileSync(join(dist, 'light.d.ts'), "export * from './types/sdk/web/bundle/light.js';\n");
writeFileSync(join(dist, 'hand-occlusion.d.ts'), "export * from './types/sdk/web/bundle/hand-occlusion.js';\n");
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.js')) files.push(p);
  }
};
walk(dist);
const sizes = Object.fromEntries(
  files.map((p) => {
    const b = readFileSync(p);
    return [p.slice(dist.length), { bytes: b.length, gzip: gzipSync(b).length }];
  }),
);
const worker = files.find((p) => /worker-.*\.js$/.test(p));
const wasm = worker ? readFileSync(worker, 'utf8').includes('data:application/wasm;base64,') : false;
const git = (c) => {
  try {
    return execSync(c, { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};
const dirty = git('git status --porcelain -- . ../../prototypes ../../bindings ../../core');
const info = {
  bundle: JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version,
  commit: git('git rev-parse HEAD'),
  dirty: !!dirty,
  builtAt: new Date().toISOString(),
  wasmCore: wasm,
  sizes,
};
writeFileSync(join(dist, 'BUILD.json'), JSON.stringify(info, null, 2) + '\n');
if (!wasm) console.warn('warning: the C++ core is not in the bundle (bindings/web: npm run build:wasm first); the tracker will use TypeScript');
if (!existsSync(join(dist, 'types/sdk/web/bundle/index.d.ts'))) throw new Error('types missing');
console.log(JSON.stringify(info, null, 2));
