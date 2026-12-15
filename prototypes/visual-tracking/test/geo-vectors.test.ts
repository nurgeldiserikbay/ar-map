/**
 * Golden vectors for engine ports of geo-alignment (Unity C#: sdk/unity CoreTests
 * GeoVectorTests): GPS fixes (and compass samples) along a walk, the fitted T_ENU_from_map
 * with σ, conversions of a few points, and refusals. Inputs are stored at full precision.
 * Regenerate after an intended change: UPDATE_VECTORS=1 npx vitest run test/geo-vectors.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { alignMapToEnu, enuFromMap, mapFromEnu, northInMap, pointSigmaM, type CompassSample, type GeoAlignResult, type GeoFix } from '../src/geo-align.ts';
import { ecefFromLla, enuFromEcef } from '../../marker-core/src/frames.ts';
import type { Vec3 } from '../src/geometry.ts';

const FILE = join(import.meta.dirname, '..', '..', '..', 'sdk', 'vectors', 'geo-align-v0.json');
const LAT0 = 43.2389, LON0 = 76.8897, H0 = 850, DEG = Math.PI / 180;
const r9 = (x: number) => Math.round(x * 1e9) / 1e9 + 0;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
const YAW = 0.7, T: Vec3 = [12, -30, 3];
const trueEnu = (p: Vec3): Vec3 => [Math.cos(YAW) * p[0] + Math.sin(YAW) * p[2] + T[0], Math.sin(YAW) * p[0] - Math.cos(YAW) * p[2] + T[1], p[1] + T[2]];
function llaOf(e: Vec3) {
  let lat = LAT0 + e[1] / 111_000, lon = LON0 + e[0] / (111_000 * Math.cos(LAT0 * DEG)), h = H0 + e[2];
  for (let i = 0; i < 5; i++) {
    const g = enuFromEcef(ecefFromLla(lat, lon, h), LAT0, LON0, H0);
    lat += (e[1] - g[1]) / 111_000;
    lon += (e[0] - g[0]) / (111_000 * Math.cos(LAT0 * DEG));
    h += e[2] - g[2];
  }
  return { lat, lon, h };
}
function walk(n = 30, m = 20): Vec3[] {
  const p: Vec3[] = [];
  for (let i = 0; i <= n; i++) p.push([0, 1.4, -i]);
  for (let i = 1; i <= m; i++) p.push([i, 1.4, -n]);
  return p;
}
function fixes(path: Vec3[], sigma: number, seed: number, withAlt = true): GeoFix[] {
  const r = rng(seed);
  return path.map((m) => {
    const e = trueEnu(m);
    const g = llaOf([e[0] + sigma * gauss(r), e[1] + sigma * gauss(r), e[2] + 2 * sigma * gauss(r)]);
    return withAlt ? { latDeg: g.lat, lonDeg: g.lon, altM: g.h, accuracyM: sigma, altAccuracyM: 2 * sigma, mapPos: m } : { latDeg: g.lat, lonDeg: g.lon, accuracyM: sigma, mapPos: m };
  });
}
function compass(n: number, sigmaDeg: number, seed: number): CompassSample[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const a = i * 0.9;
    const f: Vec3 = [Math.sin(a), 0.1, -Math.cos(a)];
    const e = trueEnu(f), o = trueEnu([0, 0, 0]);
    const heading = Math.atan2(e[0] - o[0], e[1] - o[1]) / DEG + sigmaDeg * gauss(r);
    return { forwardMap: f, headingDeg: heading, sigmaDeg };
  });
}

const res = (r: GeoAlignResult) => {
  if (!r.ok) return { ok: false, reason: r.reason };
  const a = r.alignment;
  const pts: Vec3[] = [[0, 0, 0], [5, 1, -7], [-3, 0.5, 12]];
  return {
    ok: true,
    alignment: {
      origin: a.origin, yawRad: r9(a.yawRad), t: a.t.map((x) => (x == null ? null : r9(x))), sigmaYawDeg: r9(a.sigmaYawDeg), sigmaPosM: r9(a.sigmaPosM),
      sigmaUpM: a.sigmaUpM == null ? null : r9(a.sigmaUpM), headingFrom: a.headingFrom, fixesUsed: a.fixesUsed, fixesDropped: a.fixesDropped, spanM: r9(a.spanM), rmsM: r9(a.rmsM),
    },
    enu: pts.map((p) => enuFromMap(a, p).map((x) => (Number.isNaN(x) ? null : r9(x)))),
    back: pts.map((p) => mapFromEnu(a, [p[0] + 100, p[2] - 50, p[1] + 860]).map(r9)),
    north: northInMap(a).map(r9),
    sigma: pts.map((p) => r9(pointSigmaM(a, p))),
  };
};

function build() {
  const gps = fixes(walk(), 4, 7);
  const out = gps.slice();
  out[10] = { ...out[10]!, latDeg: out[10]!.latDeg + 0.001 }; // ~111 m off
  out[25] = { ...out[25]!, lonDeg: out[25]!.lonDeg - 0.0008 };
  const shortWalk = fixes(walk(3, 0), 4, 9, false);
  const cases: { name: string; fixes: GeoFix[]; compass: CompassSample[]; options?: { minSpanM?: number; outlierSigma?: number } }[] = [
    { name: 'gps-only', fixes: gps, compass: [] },
    { name: 'gps-outliers', fixes: out, compass: [] },
    { name: 'compass-only-short-walk', fixes: shortWalk, compass: compass(12, 10, 3) },
    { name: 'gps+compass', fixes: gps, compass: compass(12, 10, 5) },
    { name: 'span-too-small', fixes: shortWalk, compass: [] },
    { name: 'small-span-allowed', fixes: shortWalk, compass: [], options: { minSpanM: 1 } },
    { name: 'too-few', fixes: [], compass: [] },
    { name: 'invalid', fixes: [{ latDeg: 95, lonDeg: 0, accuracyM: 3, mapPos: [0, 0, 0] }], compass: [] },
  ];
  return {
    version: 'geo-align-v0',
    cases: cases.map((c) => ({ ...c, expect: res(alignMapToEnu(c.fixes, c.compass, c.options)) })),
  };
}

describe('geo-align golden vectors', () => {
  it('match the committed file (sdk/vectors/geo-align-v0.json)', () => {
    const now = build();
    if (process.env.UPDATE_VECTORS) writeFileSync(FILE, JSON.stringify(now) + '\n');
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(now)));
  });
});
