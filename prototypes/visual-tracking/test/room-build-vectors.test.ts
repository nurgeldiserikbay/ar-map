/**
 * Golden vectors for engine ports of buildRoomGeometry + summarizeRoom (Unity C#: sdk/unity CoreTests
 * RoomBuildVectorTests): noisy map points of a furnished room in, room-geometry-v0 and its summary out.
 * Points are stored rounded to 1e-6 m and the reference is built from the rounded points, so both sides
 * start from the same numbers.
 * Regenerate after an intended change: UPDATE_VECTORS=1 npx vitest run test/room-build-vectors.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRoomGeometry, type MapPoint, type RoomGeometryOptions } from '../src/room-geometry.ts';
import { summarizeRoom } from '../src/room-summary.ts';
import type { Vec3 } from '../src/geometry.ts';

const FILE = join(import.meta.dirname, '..', '..', '..', 'sdk', 'vectors', 'room-build-v0.json');
const q = (x: number) => Math.round(x * 1e6) / 1e6 + 0;

/** Room 6 × 7 m (x ±3, z −4..3), 2.6 m high, a box, a table and clutter lined up on a diagonal; noisy. */
function cloud(seed: number, clutter: boolean): MapPoint[] {
  let a = seed;
  const r = () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
  const n = () => (r() - 0.5) * 0.02;
  const pts: MapPoint[] = [];
  const add = (X: Vec3, seen = 5) => pts.push({ X: [q(X[0] + n()), q(X[1] + n()), q(X[2] + n())], seen });
  for (let i = 0; i < 600; i++) add([-3 + 6 * r(), 0, -4 + 7 * r()]);
  for (let i = 0; i < 200; i++) add([-3 + 6 * r(), 2.6, -4 + 7 * r()]);
  for (let i = 0; i < 250; i++) add([-3 + 6 * r(), 2.6 * r(), -4]);
  for (let i = 0; i < 250; i++) add([3, 2.6 * r(), -4 + 7 * r()]);
  for (let i = 0; i < 250; i++) add([-3, 2.6 * r(), -4 + 7 * r()]);
  for (let i = 0; i < 60; i++) add([0.8 + 0.6 * r(), 0.5, -1.6 + 0.5 * r()]);
  for (let i = 0; i < 40; i++) add([0.8 + 0.6 * r(), 0.5 * r(), -1.1]);
  for (let i = 0; i < 40; i++) add([0.8, 0.5 * r(), -1.6 + 0.5 * r()]);
  for (let i = 0; i < 50; i++) add([r() * 4 - 2, r() * 2, r() * 4 - 2], 1);
  if (clutter) {
    for (const c of [-3.2, -2.0, -0.8])
      for (let i = 0; i < 12; i++) {
        const t = c + 0.2 * r();
        add([t + 4, 1.8 * r(), t]);
      }
    for (let i = 0; i < 60; i++) add([1.6 + 0.6 * r(), 0.7, -3.4 + 0.5 * r()]);
    // The map floor sags far from the marker (drift): a lower floor patch at the back left.
    for (let i = 0; i < 80; i++) add([-2.8 + 1.2 * r(), -0.06, 1.5 + 1.4 * r()]);
  }
  return pts;
}

const r9 = (x: number) => Math.round(x * 1e9) / 1e9 + 0;
const deep = (v: unknown): unknown => (typeof v === 'number' ? r9(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);

function build() {
  const cases: { name: string; seed: number; clutter: boolean; options: RoomGeometryOptions }[] = [
    { name: 'room-floor0', seed: 1, clutter: false, options: { floorY: 0 } },
    { name: 'room-estimated-floor', seed: 2, clutter: false, options: {} },
    { name: 'clutter', seed: 3, clutter: true, options: { floorY: 0 } },
    { name: 'clutter-coarse', seed: 4, clutter: true, options: { floorY: null, cellM: 0.2, seed: 9, minSeen: 1 } },
  ];
  return deep({
    version: 'room-build-v0-vectors-1',
    cases: cases.map(({ name, seed, clutter, options }) => {
      const points = cloud(seed, clutter);
      const g = buildRoomGeometry(points, options);
      return {
        name,
        options,
        points: points.map((p) => [...p.X, p.seen ?? 0]),
        expected: { ...g, grid: g.grid && { ...g.grid, cells: [...g.grid.cells] } },
        summary: { ...summarizeRoom(g, 0), buildMs: undefined },
      };
    }),
  });
}

describe('buildRoomGeometry golden vectors', () => {
  it('match the committed file (sdk/vectors/room-build-v0.json)', () => {
    const now = build();
    if (process.env.UPDATE_VECTORS) writeFileSync(FILE, JSON.stringify(now) + '\n');
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(now)));
    const c = (now as { cases: { expected: { walls: unknown[]; obstacles: unknown[] } }[] }).cases;
    for (const k of c) expect(k.expected.walls.length).toBeGreaterThanOrEqual(2);
    expect(c.some((k) => k.expected.obstacles.length >= 2)).toBe(true);
  });
});
