import { describe, expect, it } from 'vitest';
import { alignMapToEnu, enuFromMap, mapFromEnu, northInMap, pointSigmaM, type CompassSample, type GeoAlignment, type GeoFix } from '../src/geo-align.ts';
import { ecefFromLla, enuFromEcef } from '../../marker-core/src/frames.ts';
import type { Vec3 } from '../src/geometry.ts';

const LAT0 = 43.2389;
const LON0 = 76.8897;
const H0 = 850;
const DEG = Math.PI / 180;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());

/** Truth: map yaw 0.7 rad, map origin 12 m east and 30 m south of the reference point, map floor 3 m above it. */
const TRUE_YAW = 0.7;
const TRUE_T: Vec3 = [12, -30, 3];

/** ENU of a map point under the truth. */
function trueEnu(p: Vec3): Vec3 {
  const c = Math.cos(TRUE_YAW), s = Math.sin(TRUE_YAW);
  return [c * p[0] + s * p[2] + TRUE_T[0], s * p[0] - c * p[2] + TRUE_T[1], p[1] + TRUE_T[2]];
}

/** Geodetic coordinates of an ENU offset from the reference (small-offset start, refined with the exact forward model). */
function llaOf(e: Vec3): { lat: number; lon: number; h: number } {
  let lat = LAT0 + e[1] / 111_000;
  let lon = LON0 + e[0] / (111_000 * Math.cos(LAT0 * DEG));
  let h = H0 + e[2];
  for (let i = 0; i < 5; i++) {
    const g = enuFromEcef(ecefFromLla(lat, lon, h), LAT0, LON0, H0);
    lat += (e[1] - g[1]) / 111_000;
    lon += (e[0] - g[0]) / (111_000 * Math.cos(LAT0 * DEG));
    h += e[2] - g[2];
  }
  return { lat, lon, h };
}

/** An L-shaped walk: 30 m along map −Z, then 20 m along +X; a fix every metre. */
function walk(): Vec3[] {
  const p: Vec3[] = [];
  for (let i = 0; i <= 30; i++) p.push([0, 1.4, -i]);
  for (let i = 1; i <= 20; i++) p.push([i, 1.4, -30]);
  return p;
}

function fixes(path: Vec3[], sigma: number, r: () => number, first: Vec3 = [0, 0, 0]): GeoFix[] {
  // The first fix is the reference point itself, so the ENU origin is known exactly in the test.
  const out: GeoFix[] = [{ latDeg: LAT0, lonDeg: LON0, altM: H0, accuracyM: sigma, mapPos: mapAtReference(first) }];
  for (const m of path) {
    const e = trueEnu(m);
    const g = llaOf([e[0] + sigma * gauss(r), e[1] + sigma * gauss(r), e[2] + 2 * sigma * gauss(r)]);
    out.push({ latDeg: g.lat, lonDeg: g.lon, altM: g.h, accuracyM: sigma, altAccuracyM: 2 * sigma, mapPos: m });
  }
  return out;
}

/** Map position at the ENU reference point (inverse of the truth); `noise` shifts it. */
function mapAtReference(noise: Vec3): Vec3 {
  const c = Math.cos(TRUE_YAW), s = Math.sin(TRUE_YAW);
  const dx = -TRUE_T[0], dy = -TRUE_T[1];
  return [c * dx + s * dy + noise[0], -TRUE_T[2] + noise[1], -(-s * dx + c * dy) + noise[2]];
}

const yawErrDeg = (a: GeoAlignment) => Math.abs(Math.atan2(Math.sin(a.yawRad - TRUE_YAW), Math.cos(a.yawRad - TRUE_YAW))) / DEG;

describe('geo alignment (map → ENU from GPS fixes and compass)', () => {
  it('recovers the exact alignment from noiseless fixes', () => {
    const fx = fixes(walk(), 1e-6, rng(1)).map((f) => ({ ...f, accuracyM: 3 }));
    const r = alignMapToEnu(fx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const a = r.alignment;
    expect(yawErrDeg(a)).toBeLessThan(1e-4);
    for (const p of [[0, 0, 0], [5, 1, -7], [-20, 0, 40]] as Vec3[]) {
      const e = enuFromMap(a, p);
      const t = trueEnu(p);
      expect(Math.hypot(e[0] - t[0], e[1] - t[1])).toBeLessThan(1e-3);
      expect(Math.abs(e[2] - t[2])).toBeLessThan(1e-3);
      const back = mapFromEnu(a, e);
      expect(Math.hypot(back[0] - p[0], back[1] - p[1], back[2] - p[2])).toBeLessThan(1e-9);
    }
    expect(a.headingFrom).toBe('gps');
  });

  it('GPS σ 5 m over a 50 m walk: yaw within ~3σ, and the reported σ is honest over 200 walks', () => {
    let within = 0;
    let sumErr = 0;
    let sigma = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const r = alignMapToEnu(fixes(walk(), 5, rng(seed)));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const e = yawErrDeg(r.alignment);
      sumErr += e;
      sigma = r.alignment.sigmaYawDeg;
      if (e <= 3 * r.alignment.sigmaYawDeg) within++;
    }
    expect(within).toBeGreaterThanOrEqual(195);
    expect(sumErr / 200).toBeLessThan(2 * sigma);
    expect(sigma).toBeLessThan(4); // ≈ 3.4° for this walk: at 20 m from the walk that is ~1.2 m sideways
  });

  it('refuses GPS-only heading from a short walk, accepts it with a compass', () => {
    const short = walk().slice(0, 6); // 5 m
    const fx = fixes(short, 5, rng(3)).slice(1); // without the reference fix (it lies ~30 m away)
    expect(alignMapToEnu(fx)).toEqual({ ok: false, reason: 'span-too-small' });
    const compass: CompassSample[] = [];
    const r0 = rng(9);
    for (let i = 0; i < 10; i++) {
      // Camera looking along map −Z; its true compass heading follows from the truth yaw.
      const f: Vec3 = [Math.sin(i * 0.2), 0, -Math.cos(i * 0.2)];
      const east = Math.cos(TRUE_YAW) * f[0] + Math.sin(TRUE_YAW) * f[2];
      const north = Math.sin(TRUE_YAW) * f[0] - Math.cos(TRUE_YAW) * f[2];
      compass.push({ forwardMap: f, headingDeg: Math.atan2(east, north) / DEG + 10 * gauss(r0), sigmaDeg: 10 });
    }
    const r = alignMapToEnu(fx, compass);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.alignment.headingFrom).toBe('compass');
    expect(yawErrDeg(r.alignment)).toBeLessThan(3 * r.alignment.sigmaYawDeg);
    expect(r.alignment.sigmaYawDeg).toBeCloseTo(10 / Math.sqrt(10), 1);
    // North in the map is where the truth puts it.
    const n = northInMap(r.alignment);
    const tn = [Math.sin(TRUE_YAW), 0, -Math.cos(TRUE_YAW)];
    expect(Math.acos(Math.min(1, n[0] * tn[0]! + n[2] * tn[2]!)) / DEG).toBeLessThan(3 * r.alignment.sigmaYawDeg);
  });

  it('drops a GPS jump (multipath next to a building) and still fits', () => {
    const fx = fixes(walk(), 4, rng(5));
    const bad = fixes([[0, 1.4, -15]], 4, rng(6))[1]!;
    const e = enuFromEcef(ecefFromLla(bad.latDeg, bad.lonDeg, bad.altM!), LAT0, LON0, H0);
    const g = llaOf([e[0] + 60, e[1] - 40, e[2]]);
    fx.splice(16, 0, { ...bad, latDeg: g.lat, lonDeg: g.lon });
    const r = alignMapToEnu(fx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.alignment.fixesDropped).toBeGreaterThanOrEqual(1);
    expect(yawErrDeg(r.alignment)).toBeLessThan(3 * r.alignment.sigmaYawDeg);
    expect(r.alignment.rmsM).toBeLessThan(8);
  });

  it('point σ grows with distance from the origin (yaw lever arm)', () => {
    const r = alignMapToEnu(fixes(walk(), 5, rng(7)));
    if (!r.ok) throw new Error(r.reason);
    const a = r.alignment;
    expect(pointSigmaM(a, [0, 0, 0])).toBeCloseTo(a.sigmaPosM, 9);
    expect(pointSigmaM(a, [0, 0, -100])).toBeGreaterThan(a.sigmaPosM);
  });

  it('rejects invalid input', () => {
    expect(alignMapToEnu([])).toEqual({ ok: false, reason: 'too-few-fixes' });
    expect(alignMapToEnu([{ latDeg: 95, lonDeg: 0, accuracyM: 5, mapPos: [0, 0, 0] }])).toEqual({ ok: false, reason: 'invalid-fix' });
    expect(alignMapToEnu([{ latDeg: 40, lonDeg: 0, accuracyM: 0, mapPos: [0, 0, 0] }])).toEqual({ ok: false, reason: 'invalid-fix' });
  });
});
