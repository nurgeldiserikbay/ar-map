import { describe, expect, it } from 'vitest';
import { FREE, OBSTACLE, type RoomGeometry } from '../src/room-geometry.ts';
import { buildNavGrid, canStand, findPath, lineWalkable } from '../src/room-nav.ts';

/** Room x ±2, z ±2 (cells 0.1 m), all floor seen; a sofa x −1..1, z −0.2..0.2; one wall x = 2. */
function geometry(opts: { gapAtXm?: number } = {}): RoomGeometry {
  const cellM = 0.1;
  const cols = 40;
  const rows = 40;
  const cells = new Uint8Array(cols * rows).fill(FREE);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = -2 + (i + 0.5) * cellM;
      const z = -2 + (j + 0.5) * cellM;
      if (Math.abs(z) < 0.2 && x > -1 && x < 1) cells[j * cols + i] = OBSTACLE;
      // A wall of furniture across the room, with an optional gap.
      if (opts.gapAtXm !== undefined && Math.abs(z - 1) < 0.1 && Math.abs(x - opts.gapAtXm) > 0.2) cells[j * cols + i] = OBSTACLE;
    }
  return {
    version: 'room-geometry-v0',
    points: { used: 500, total: 500 },
    floor: { y: 0, points: 300 },
    ceiling: null,
    walls: [{ normal: [-1, 0], d: -2, from: [2, -2], to: [2, 2], yMin: 0, yMax: 2.5, points: 50, rmsM: 0.01 }],
    obstacles: [{ min: [-1, 0, -0.2], max: [1, 0.45, 0.2], points: 40 }],
    grid: { cellM, x0: -2, z0: -2, cols, rows, cells },
  };
}

describe('room navigation', () => {
  const nav = buildNavGrid(geometry(), { agentRadiusM: 0.15 })!;

  it('keeps the agent away from the sofa and the wall by its radius', () => {
    expect(canStand(nav, 0, 0)).toBe(false);
    expect(canStand(nav, 0, 0.3)).toBe(false); // 0.1 m from the sofa
    expect(canStand(nav, 0, 0.45)).toBe(true);
    expect(canStand(nav, 1.9, 1)).toBe(false); // 0.1 m from the wall
    expect(canStand(nav, 1.7, 1)).toBe(true);
  });

  it('walks around the sofa, never through it, nearly as short as the true shortest way', () => {
    const p = findPath(nav, [0, -1], [0, 1])!;
    expect(p).not.toBeNull();
    for (let q = 1; q < p.points.length; q++) expect(lineWalkable(nav, p.points[q - 1]!, p.points[q]!)).toBe(true);
    // Around the end of the sofa (x = ±1, plus radius): about 2 × hypot(1.15, 1) ≈ 3.05 m.
    expect(p.lengthM).toBeGreaterThan(2.9);
    expect(p.lengthM).toBeLessThan(3.4);
    expect(p.points.length).toBeLessThan(8);
    expect(p.unknownShare).toBe(0);
  });

  it('finds the only gap and refuses one narrower than the agent', () => {
    const wide = buildNavGrid(geometry({ gapAtXm: -1.5 }), { agentRadiusM: 0.1 })!;
    const p = findPath(wide, [1.5, 0.5], [1.5, 1.6])!;
    expect(p).not.toBeNull();
    expect(Math.min(...p.points.map((q) => q[0]))).toBeLessThan(-1.2);
    const fat = buildNavGrid(geometry({ gapAtXm: -1.5 }), { agentRadiusM: 0.3 })!;
    expect(findPath(fat, [1.5, 0.5], [1.5, 1.6])).toBeNull();
  });

  it('treats unseen floor as walkable but costly, or blocked when asked', () => {
    const g = geometry();
    // Unseen strip along the shortcut side x > 0 near the sofa.
    for (let j = 0; j < 40; j++) for (let i = 30; i < 40; i++) g.grid!.cells[j * 40 + i] = 0;
    // Standing in the unseen strip is allowed only with the soft setting.
    expect(canStand(buildNavGrid(g)!, 1.5, -1)).toBe(true);
    expect(canStand(buildNavGrid(g, { unknown: 'blocked' })!, 1.5, -1)).toBe(false);
    // From near the right end of the sofa, the way round its right end (unseen) is shorter;
    // the soft grid may take it, the strict one must go round the left end.
    const strict = findPath(buildNavGrid(g, { unknown: 'blocked' })!, [0.7, -1], [0.7, 1])!;
    expect(strict).not.toBeNull();
    expect(strict.unknownShare).toBe(0);
    expect(Math.min(...strict.points.map((q) => q[0]))).toBeLessThan(-1);
    const soft = findPath(buildNavGrid(g)!, [0.7, -1], [0.7, 1])!;
    expect(soft.lengthM).toBeLessThanOrEqual(strict.lengthM + 1e-9);
    expect(buildNavGrid({ ...g, grid: null })).toBeNull();
  });
});
