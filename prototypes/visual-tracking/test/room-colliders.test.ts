import { describe, expect, it } from 'vitest';
import { insideBox, roomColliders } from '../src/room-colliders.ts';
import type { RoomGeometry, Wall } from '../src/room-geometry.ts';
import type { Vec3 } from '../src/geometry.ts';

const wall = (normal: [number, number], d: number, from: [number, number], to: [number, number]): Wall => ({ normal, d, from, to, yMin: 0.1, yMax: 2.3, points: 100, rmsM: 0.01 });

// Room x ±3, z −4..3 (as the synthetic scene); a sofa box.
const g: RoomGeometry = {
  version: 'room-geometry-v0',
  points: { used: 1000, total: 1000 },
  floor: { y: 0, points: 500 },
  ceiling: null,
  walls: [
    wall([-1, 0], -3, [3, -4], [3, 3]), // right wall x = 3, normal into the room (−x)
    wall([0, 1], -4, [-3, -4], [3, -4]), // back wall z = −4
    wall([Math.SQRT1_2, Math.SQRT1_2], -Math.SQRT2 * 2, [-3, -1], [-1, -3]), // diagonal wall
  ],
  obstacles: [{ min: [1, 0, -2], max: [2, 0.8, -1], points: 50 }],
  grid: null,
};

const hit = (cs: ReturnType<typeof roomColliders>, p: Vec3) => cs.filter((b) => insideBox(b, p)).map((b) => b.kind);

describe('room colliders', () => {
  const cs = roomColliders(g);

  it('one box per wall and obstacle plus a floor slab; no ceiling slab without a ceiling', () => {
    expect(cs.filter((b) => b.kind === 'wall').length).toBe(3);
    expect(cs.filter((b) => b.kind === 'obstacle').length).toBe(1);
    expect(cs.filter((b) => b.kind === 'floor').length).toBe(1);
    expect(cs.filter((b) => b.kind === 'ceiling').length).toBe(0);
  });

  it('walls sit behind the surface: inside the room is free, just outside is solid', () => {
    expect(hit(cs, [2.95, 1, 0])).toEqual([]);
    expect(hit(cs, [3.05, 1, 0])).toEqual(['wall']);
    expect(hit(cs, [0, 1, -3.95])).toEqual([]);
    expect(hit(cs, [0, 1, -4.05])).toEqual(['wall']);
    // Diagonal wall: plane x + z = −4, so (−2, −2) is on it; inside is towards the origin.
    expect(hit(cs, [-1.95, 1, -1.95])).toEqual([]);
    expect(hit(cs, [-2.05, 1, -2.05])).toEqual(['wall']);
    // Wall ends extend a little past what was seen (closed corners), not forever.
    expect(hit(cs, [3.05, 1, 3.1])).toEqual(['wall']);
    expect(hit(cs, [3.05, 1, 3.5])).toEqual([]);
  });

  it('floor slab under y = 0, obstacle grown by 2 cm', () => {
    expect(hit(cs, [0, 0.01, 0])).toEqual([]);
    expect(hit(cs, [0, -0.05, 0])).toEqual(['floor']);
    expect(hit(cs, [1.5, 0.81, -1.5])).toEqual(['obstacle']);
    expect(hit(cs, [1.5, 0.83, -1.5])).toEqual([]);
  });

  it("'lh' is the same room with z flipped (and rotations mirrored)", () => {
    const lh = roomColliders(g, { handedness: 'lh' });
    for (const p of [[3.05, 1, 0], [-2.05, 1, -2.05], [-1.95, 1, -1.95], [0, 1, -4.05], [1.5, 0.5, -1.5], [0.3, 1.2, 0.7]] as Vec3[])
      expect(hit(lh, [p[0], p[1], -p[2]])).toEqual(hit(cs, p));
    const d = lh.find((b) => b.kind === 'wall' && Math.abs(b.yawRad) > 0.1 && Math.abs(Math.abs(b.yawRad) - Math.PI / 2) > 0.1)!;
    const r = cs.find((b) => b.kind === 'wall' && Math.abs(b.yawRad) > 0.1 && Math.abs(Math.abs(b.yawRad) - Math.PI / 2) > 0.1)!;
    expect(d.yawRad).toBeCloseTo(-r.yawRad);
    expect(d.rotation[1]).toBeCloseTo(Math.sin(d.yawRad / 2));
  });

  it('a ceiling adds a slab and sets the wall height', () => {
    const c = roomColliders({ ...g, ceiling: { y: 2.6, points: 100 } });
    expect(hit(c, [0, 2.65, 0])).toEqual(['ceiling']);
    const w = c.find((b) => b.kind === 'wall')!;
    expect(w.center[1] + w.halfExtents[1]).toBeCloseTo(2.6);
  });
});
