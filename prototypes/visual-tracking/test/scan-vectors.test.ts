/**
 * Golden vectors for engine ports of scan coverage and the "where to look next" hint
 * (Unity C#: sdk/unity CoreTests ScanVectorTests). A 6 × 5 m room as wall points, a first
 * scan walking part of it, and the expected coverage and hints for several current views.
 * Regenerate after an intended change: UPDATE_VECTORS=1 npx vitest run test/scan-vectors.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanCoverage, scanHint, type ScanCoverage } from '../src/scan-coverage.ts';
import { lookAtCV } from '../sim/trajectory.ts';
import { cameraCenter, type Rt, type Vec3 } from '../src/geometry.ts';

const FILE = join(import.meta.dirname, '..', '..', '..', 'sdk', 'vectors', 'scan-coverage-v0.json');
const r9 = (x: number) => Math.round(x * 1e9) / 1e9 + 0;

function points(): Vec3[] {
  const p: Vec3[] = [];
  for (let y = 0.2; y < 2.4; y += 0.3)
    for (let s = -3; s <= 3; s += 0.25) {
      p.push([s, y, -2.5], [s, y, 2.5]);
      if (Math.abs(s) <= 2.5) p.push([-3, y, s], [3, y, s]);
    }
  // A sofa near the −X wall.
  for (let x = -2.6; x <= -1.8; x += 0.2) for (let z = -1; z <= 1; z += 0.2) p.push([x, 0.5, z]);
  return p.map((q) => q.map(r9) as Vec3);
}

const view = (eye: Vec3, yawDeg: number, pitch = 0): Rt => {
  const a = (yawDeg * Math.PI) / 180;
  return lookAtCV(eye, [eye[0] + Math.sin(a), eye[1] + pitch, eye[2] - Math.cos(a)]);
};

function keyframes(): Rt[] {
  const k: Rt[] = [];
  // Standing in the middle, turning from −90° to +90°: near the front wall, far from the sides.
  for (let yaw = -90; yaw <= 90; yaw += 15) k.push(view([0, 1.4, 0.5], yaw));
  // Then walking towards the front wall (near views), and one view of the floor (ignored).
  for (let z = 0; z >= -1.5; z -= 0.5) k.push(view([0.5, 1.4, z], 10));
  k.push(view([0, 1.4, 0], 0, -3));
  // Back corner, looking into the room: far views of the front.
  k.push(view([2.5, 1.4, 2], -30), view([2.5, 1.4, 2], -45));
  return k;
}

const out = (T: Rt) => ({ R: [...T.R].map(r9), c: cameraCenter(T).map(r9) });
const cov = (c: ScanCoverage) => ({ score: r9(c.score), sectors: c.sectors.map((s) => ({ yawDeg: r9(s.yawDeg), views: s.views, near: s.near, far: s.far })) });

function build() {
  const pts = points();
  // Round-trip through the stored form so both sides start from the same numbers.
  const kfs = keyframes().map(out);
  const asRt = (v: { R: number[]; c: number[] }): Rt => {
    const R = v.R as Rt['R'];
    const c = v.c;
    return { R, t: [-(R[0] * c[0]! + R[1] * c[1]! + R[2] * c[2]!), -(R[3] * c[0]! + R[4] * c[1]! + R[5] * c[2]!), -(R[6] * c[0]! + R[7] * c[1]! + R[8] * c[2]!)] };
  };
  const kfRt = kfs.map(asRt);
  const half = scanCoverage(kfRt.slice(0, 8), pts);
  const full = scanCoverage(kfRt, pts);
  const six = scanCoverage(kfRt, pts, { sectors: 6, minViews: 1, farM: 2.5 });
  const currents = [view([0, 1.4, 0], 0), view([0, 1.4, 0], 100), view([0, 1.4, 0], 170), view([0, 1.4, 0], -150), view([1, 1.4, 1], -60)].map(out);
  const hints = currents.map((c) => {
    const T = asRt(c);
    return { current: c, half: scanHint(half, T), full: scanHint(full, T), six: scanHint(six, T, { sectors: 6, minViews: 1 }) };
  });
  const all = { sectors: Array.from({ length: 8 }, (_, i) => ({ yawDeg: i * 45, views: 3, near: true, far: true })), score: 1 };
  return {
    version: 'scan-coverage-v0',
    points: pts,
    keyframes: kfs,
    half: cov(half),
    full: cov(full),
    six: cov(six),
    sixOptions: { sectors: 6, minViews: 1, farM: 2.5 },
    hints: hints.map((h) => ({ ...h, half: { ...h.half, turnDeg: r9(h.half.turnDeg) }, full: { ...h.full, turnDeg: r9(h.full.turnDeg) }, six: { ...h.six, turnDeg: r9(h.six.turnDeg) } })),
    doneHint: scanHint(all, asRt(currents[0]!)),
  };
}

describe('scan coverage golden vectors', () => {
  it('match the committed file (sdk/vectors/scan-coverage-v0.json)', () => {
    const now = build();
    if (process.env.UPDATE_VECTORS) writeFileSync(FILE, JSON.stringify(now) + '\n');
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
  });
});
