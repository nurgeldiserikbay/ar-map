import { describe, expect, it } from 'vitest';
import { buildRoomGeometry, floorSpot, type MapPoint } from '../src/room-geometry.ts';
import type { Vec3 } from '../src/geometry.ts';
import { roomLine, summarizeRoom } from '../src/room-summary.ts';

/** Points of a room 6 × 7 m (x ±3, z −4..3), 2.6 m high, with a 0.6 × 0.5 × 0.5 m box at (0.8, −1.6), noisy. */
function roomCloud(seed = 1): MapPoint[] {
  let a = seed;
  const r = () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
  const n = () => (r() - 0.5) * 0.02;
  const pts: MapPoint[] = [];
  const add = (X: Vec3) => pts.push({ X: [X[0] + n(), X[1] + n(), X[2] + n()], seen: 5 });
  for (let i = 0; i < 600; i++) add([-3 + 6 * r(), 0, -4 + 7 * r()]); // floor
  for (let i = 0; i < 200; i++) add([-3 + 6 * r(), 2.6, -4 + 7 * r()]); // ceiling
  for (let i = 0; i < 250; i++) add([-3 + 6 * r(), 2.6 * r(), -4]); // far wall
  for (let i = 0; i < 250; i++) add([3, 2.6 * r(), -4 + 7 * r()]); // right wall
  for (let i = 0; i < 250; i++) add([-3, 2.6 * r(), -4 + 7 * r()]); // left wall
  // Box: top and two sides.
  for (let i = 0; i < 60; i++) add([0.8 + 0.6 * r(), 0.5, -1.6 + 0.5 * r()]);
  for (let i = 0; i < 40; i++) add([0.8 + 0.6 * r(), 0.5 * r(), -1.1]);
  for (let i = 0; i < 40; i++) add([0.8, 0.5 * r(), -1.6 + 0.5 * r()]);
  // Unreliable points are ignored.
  for (let i = 0; i < 50; i++) pts.push({ X: [r() * 4 - 2, r() * 2, r() * 4 - 2], seen: 1 });
  return pts;
}

describe('buildRoomGeometry: clutter lined up by chance is not a wall', () => {
  it('keeps the table behind scattered clusters on one diagonal line', () => {
    let a = 7;
    const r = () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
    const pts = roomCloud();
    // Three tight clusters 1.2 m apart on the line x = z + 4 (heights up to 1.8 m), like a
    // table edge, a sofa side and a corner that a RANSAC line happens to join.
    for (const c of [-3.2, -2.0, -0.8])
      for (let i = 0; i < 12; i++) {
        const t = c + 0.2 * r();
        pts.push({ X: [t + 4, 1.8 * r(), t], seen: 5 });
      }
    // A table behind that line (seen from the origin).
    for (let i = 0; i < 60; i++) pts.push({ X: [1.6 + 0.6 * r(), 0.7, -3.4 + 0.5 * r()], seen: 5 });
    const g = buildRoomGeometry(pts, { floorY: 0 });
    expect(g.walls.every((w) => Math.abs(w.normal[0]) < 0.2 || Math.abs(w.normal[1]) < 0.2)).toBe(true);
    expect(g.obstacles.some((o) => o.min[0] < 1.9 && o.max[0] > 1.9 && o.min[2] < -3.1 && o.max[2] > -3.1)).toBe(true);
  });
});

describe('buildRoomGeometry', () => {
  const g = buildRoomGeometry(roomCloud(), { floorY: 0 });

  it('finds floor, ceiling and the three walls (normals into the room)', () => {
    expect(g.floor!.y).toBeCloseTo(0, 1);
    expect(g.ceiling!.y).toBeCloseTo(2.6, 1);
    expect(g.walls.length).toBe(3);
    const near = (x: number, z: number) => g.walls.find((w) => Math.abs(w.normal[0] - x) < 0.05 && Math.abs(w.normal[1] - z) < 0.05);
    expect(near(0, 1)!.d).toBeCloseTo(-4, 1); // far wall z = −4, normal +z into the room
    expect(near(-1, 0)!.d).toBeCloseTo(-3, 1); // right wall x = 3, normal −x
    expect(near(1, 0)!.d).toBeCloseTo(-3, 1);
  });

  it('finds the box as one obstacle with its footprint and height', () => {
    expect(g.obstacles.length).toBe(1);
    const b = g.obstacles[0]!;
    expect(b.min[0]).toBeCloseTo(0.8, 1);
    expect(b.max[0]).toBeCloseTo(1.4, 1);
    expect(b.min[2]).toBeCloseTo(-1.6, 1);
    expect(b.max[2]).toBeCloseTo(-1.1, 1);
    expect(b.max[1]).toBeCloseTo(0.5, 1);
  });

  it('floorSpot: free in the open, blocked on the box and at the wall', () => {
    expect(floorSpot(g, -1, 0, 0.3)).toBe('free');
    expect(floorSpot(g, 1.1, -1.35, 0.2)).toBe('blocked');
    expect(floorSpot(g, 2.9, 0, 0.3)).toBe('blocked');
  });

  it('estimates the floor without a marker hint and is deterministic', () => {
    const h = buildRoomGeometry(roomCloud(), { floorY: null });
    expect(h.floor!.y).toBeCloseTo(0, 1);
    expect(JSON.stringify(buildRoomGeometry(roomCloud(), { floorY: 0 }).walls)).toBe(JSON.stringify(g.walls));
  });

  it('too few points: no geometry, no throw', () => {
    expect(buildRoomGeometry([{ X: [0, 0, 0] }]).floor).toBeNull();
  });
});

describe('summarizeRoom', () => {
  it('gives the tape-measurable numbers: wall-to-wall span, height, box size', () => {
    const s = summarizeRoom(buildRoomGeometry(roomCloud(), { floorY: 0 }), 12.34);
    expect(s.walls.length).toBe(3);
    expect(s.spansM.length).toBe(1);
    expect(s.spansM[0]).toBeCloseTo(6, 1);
    expect(s.heightM).toBeCloseTo(2.6, 1);
    expect(s.obstacles.length).toBe(1);
    expect(s.obstacles[0]!.size[1]).toBeGreaterThan(0.3);
    expect(s.grid!.free + s.grid!.obstacle + s.grid!.outside + s.grid!.unknown).toBeCloseTo(1, 2);
    expect(s.buildMs).toBe(12.3);
    expect(roomLine(s)).toContain('6.0');
  });
});
