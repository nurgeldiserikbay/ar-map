import { describe, expect, it } from 'vitest';
import { roomOccluderMesh } from '../src/room-occluder.ts';
import type { RoomGeometry } from '../src/room-geometry.ts';

const g: RoomGeometry = {
  version: 'room-geometry-v0',
  points: { used: 0, total: 0 },
  floor: { y: 0, points: 100 },
  ceiling: null,
  walls: [{ normal: [0, 1], d: -4, from: [-3, -4], to: [3, -4], yMin: 0, yMax: 2, points: 50, rmsM: 0.01 }],
  obstacles: [
    { min: [0.3, 0, -3.4], max: [1.1, 0.7, -2.9], points: 40 },
    { min: [0, 0, 0], max: [0.04, 0.5, 0.04], points: 9 }, // thinner than the shrink: dropped
  ],
  grid: null,
};

describe('roomOccluderMesh', () => {
  it('one quad per wall, pushed back behind the seen plane; one open-bottom box per obstacle', () => {
    const m = roomOccluderMesh(g);
    expect(m.walls).toBe(1);
    expect(m.boxes).toBe(1);
    expect(m.positions.length / 3).toBe(4 + 8);
    expect(m.indices.length / 3).toBe(2 + 10);
    expect(m.positions[2]).toBeCloseTo(-4.06, 5); // wall z, 6 cm behind
    expect(m.positions[10]).toBeCloseTo(2.5, 5); // no ceiling: default top
    const ys = Array.from(m.positions.slice(12)).filter((_, i) => i % 3 === 1);
    expect(Math.max(...ys)).toBeCloseTo(0.67, 5); // box top shrunk by 3 cm
    for (const i of m.indices) expect(i).toBeLessThan(m.positions.length / 3);
  });

  it("'lh' flips z only", () => {
    const rh = roomOccluderMesh(g);
    const lh = roomOccluderMesh(g, { handedness: 'lh' });
    for (let i = 0; i < rh.positions.length; i++) expect(lh.positions[i]).toBeCloseTo(i % 3 === 2 ? -rh.positions[i]! : rh.positions[i]!, 6);
    expect(Array.from(lh.indices)).toEqual(Array.from(rh.indices));
  });

  it('uses the ceiling when seen', () => {
    const m = roomOccluderMesh({ ...g, ceiling: { y: 2.6, points: 30 } });
    expect(m.positions[10]).toBeCloseTo(2.6, 5);
  });
});
