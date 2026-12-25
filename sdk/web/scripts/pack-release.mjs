// Packs the built bundle (dist/, after `npm run build:bundle`) as an npm tarball that a game installs
// or vendors as it is: `npm install ./ar-map-sdk-web.tgz` (or the release URL) gives
// `import { startVoTracking } from '@ar-map/sdk-web'` plus the /world-tracking, /light and
// /hand-occlusion entries, with types. Refuses a bundle without the C++ core or built from
// uncommitted sources. Writes release/ar-map-sdk-web-<version>-<sha8>.tgz, release/ar-map-sdk-web.tgz
// (same bytes, fixed name) and their .sha256, and release/BUILD.json.
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, createReadStream, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const out = join(root, 'release');
const build = JSON.parse(readFileSync(join(dist, 'BUILD.json'), 'utf8'));
const allowDirty = process.argv.includes('--allow-dirty');
if (!build.wasmCore) throw new Error('dist has no C++ core: build bindings/web (npm run build:wasm) before the bundle');
if (build.dirty && !allowDirty) throw new Error('dist was built from uncommitted sources (pass --allow-dirty for a local try)');
if (!build.commit) throw new Error('BUILD.json has no commit');

const entry = (name, types) => ({ types: `./${types}`, import: `./${name}`, default: `./${name}` });
const pkg = {
  name: '@ar-map/sdk-web',
  version: `${build.bundle}-${build.commit.slice(0, 8)}`,
  description: 'AR Map web SDK: camera tracking without ARCore (printed marker + room map), session state, engine axes, room geometry, light, hand occlusion. Game-agnostic.',
  type: 'module',
  license: 'UNLICENSED',
  main: './ar-map-web.js',
  types: './ar-map-web.d.ts',
  exports: {
    '.': entry('ar-map-web.js', 'ar-map-web.d.ts'),
    './world-tracking': entry('world-tracking.js', 'world-tracking.d.ts'),
    './light': entry('light.js', 'light.d.ts'),
    './hand-occlusion': entry('hand-occlusion.js', 'hand-occlusion.d.ts'),
    './BUILD.json': './BUILD.json',
  },
  sideEffects: false,
  arMap: { commit: build.commit, builtAt: build.builtAt, wasmCore: build.wasmCore },
};

const stage = join(out, 'stage');
rmSync(out, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
const pkgDir = join(stage, 'package');
cpSync(dist, pkgDir, { recursive: true });
writeFileSync(join(pkgDir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
writeFileSync(
  join(pkgDir, 'README.md'),
  `# @ar-map/sdk-web ${pkg.version}\n\nBuilt from ar-map commit ${build.commit} (${build.builtAt}).\n` +
    'How to connect a game: docs/integration/connect-a-game.md in the ar-map repository.\n',
);

const versioned = `ar-map-sdk-web-${pkg.version}.tgz`;
// Reproducible tarball: fixed order, owner and times (the commit's time), so the same commit packs to the same bytes.
const mtime = execFileSync('git', ['log', '-1', '--format=%cI', build.commit], { cwd: root, encoding: 'utf8' }).trim();
execFileSync('tar', ['--sort=name', `--mtime=${mtime}`, '--owner=0', '--group=0', '--numeric-owner', '-I', 'gzip -n', '-C', stage, '-cf', join(out, versioned), 'package']);
copyFileSync(join(out, versioned), join(out, 'ar-map-sdk-web.tgz'));
copyFileSync(join(dist, 'BUILD.json'), join(out, 'BUILD.json'));
const sha = (f) =>
  new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(join(out, f)).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', fail);
  });
for (const f of [versioned, 'ar-map-sdk-web.tgz']) writeFileSync(join(out, `${f}.sha256`), `${await sha(f)}  ${f}\n`);
rmSync(stage, { recursive: true, force: true });
console.log(JSON.stringify({ tarball: versioned, version: pkg.version, sha256: await sha(versioned) }));
