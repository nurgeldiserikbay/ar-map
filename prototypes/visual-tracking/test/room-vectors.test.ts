/**
 * Golden vectors for engine ports of the room helpers (Unity C#: sdk/unity CoreTests
 * RoomVectorTests). One room-geometry-v0 (JSON form: grid.cells as a number array) and
 * the expected colliders, occluder mesh and floorSpot answers, both handednesses.
 * Regenerate after an intended change: UPDATE_VECTORS=1 npx vitest run test/room-vectors.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { roomColliders } from '../src/room-colliders.ts';
import { roomOccluderMesh } from '../src/room-occluder.ts';
import { floorSpot, type RoomGeometry, type Wall } from '../src/room-geometry.ts';
import { buildNavGrid, canStand, findPath } from '../src/room-nav.ts';
import { roomChanges } from '../src/room-changes.ts';

const FILE = join(import.meta.dirname, '..', '..', '..', 'sdk', 'vectors', 'room-geometry-v0.json');
const wall = (normal: [number, number], d: number, from: [number, number], to: [number, number]): Wall => ({ normal, d, from, to, yMin: 0.1, yMax: 2.3, points: 100, rmsM: 0.01 });

function room(): RoomGeometry {
  const cellM = 0.25, x0 = -3, z0 = -4, cols = 24, rows = 28;
  const cells = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = x0 + (i + 0.5) * cellM, z = z0 + (j + 0.5) * cellM;
      cells[j * cols + i] = x + z < -4 ? 3 : x > 1 && x < 2 && z > -2 && z < -1 ? 2 : z > 1.5 ? 0 : 1;
    }
  return {
    version: 'room-geometry-v0',
    points: { used: 1000, total: 1200 },
    floor: { y: 0.01, points: 500 },
    ceiling: { y: 2.6, points: 80 },
    walls: [
      wall([-1, 0], -3, [3, -4], [3, 3]),
      wall([0, 1], -4, [-3, -4], [3, -4]),
      wall([Math.SQRT1_2, Math.SQRT1_2], -Math.SQRT2 * 2, [-3, -1], [-1, -3]),
    ],
    obstacles: [
      { min: [1, 0, -2], max: [2, 0.8, -1], points: 50 },
      { min: [-1, 0.6, 1], max: [-0.5, 0.65, 1.4], points: 9 },
    ],
    grid: { cellM, x0, z0, cols, rows, cells },
  };
}

const r = (x: number) => Math.round(x * 1e9) / 1e9 + 0; // + 0: JSON has no −0
const deep = (v: unknown): unknown => (typeof v === 'number' ? r(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);

function build() {
  const g = room();
  const geometry = { ...g, grid: { ...g.grid!, cells: [...g.grid!.cells] } };
  const out: Record<string, unknown> = { version: 'room-geometry-v0-vectors-1', geometry };
  for (const h of ['rh', 'lh'] as const) {
    out[`colliders_${h}`] = roomColliders(g, { handedness: h });
    const m = roomOccluderMesh(g, { handedness: h });
    out[`occluder_${h}`] = { positions: [...m.positions], indices: [...m.indices], walls: m.walls, boxes: m.boxes };
  }
  const spots: [number, number, number][] = [[0, 0, 0.3], [1.5, -1.5, 0.2], [2.9, 0, 0.3], [-2.5, -2.5, 0.2], [0, 2.5, 0.3], [0, 1.4, 0.3], [-1, -1, 0.5]];
  out.floorSpot = spots.map(([x, z, rad]) => ({ x, z, radiusM: rad, expected: floorSpot(g, x, z, rad) }));
  const routes: [number, number, number, number][] = [[0, 0, 2.5, -2.5], [-1, 1, 2.5, -1.5], [0, -3.5, 0, 2.5], [1.5, -1.5, 0, 0], [-2.9, -2.9, 0, 0], [2.6, 2.6, -2.6, 2.6]];
  const navCases: { name: string; opts: { agentRadiusM?: number; unknown?: number | 'blocked' } }[] = [
    { name: 'default', opts: {} },
    { name: 'wide-blocked', opts: { agentRadiusM: 0.3, unknown: 'blocked' } },
  ];
  out.nav = navCases.map(({ name, opts }) => {
    const n = buildNavGrid(g, opts)!;
    return {
      name,
      options: opts,
      cost: [...n.cost],
      canStand: [[0, 0], [1.5, -1.5], [2.9, 0], [0, 2.5]].map(([x, z]) => ({ x, z, expected: canStand(n, x!, z!) })),
      paths: routes.map(([ax, az, bx, bz]) => ({ from: [ax, az], to: [bx, bz], expected: findPath(n, [ax, az], [bx, bz]) })),
    };
  });
  // A second visit: the sofa moved 1.5 m left, a box appeared at the back, part of the floor not seen.
  const later = room();
  const lc = later.grid!;
  for (let j = 0; j < lc.rows; j++)
    for (let i = 0; i < lc.cols; i++) {
      const x = lc.x0 + (i + 0.5) * lc.cellM, z = lc.z0 + (j + 0.5) * lc.cellM;
      const k = j * lc.cols + i;
      if (lc.cells[k] === 3) continue;
      lc.cells[k] = x > -0.5 && x < 0.5 && z > -2 && z < -1 ? 2 : x > 1.5 && x < 2.5 && z > -3.5 && z < -3 ? 2 : z > 1.5 || (x < -2 && z > 0) ? 0 : 1;
    }
  out.changes = {
    later: { ...later, grid: { ...lc, cells: [...lc.cells] } },
    expected: roomChanges(g, later),
  };
  return deep(out);
}

describe('room-geometry-v0 golden vectors', () => {
  it('match the committed file (sdk/vectors/room-geometry-v0.json)', () => {
    const now = build();
    if (process.env.UPDATE_VECTORS) writeFileSync(FILE, JSON.stringify(now, null, 1) + '\n');
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
    const spots = (now as { floorSpot: { expected: string }[] }).floorSpot.map((s) => s.expected);
    expect(new Set(spots)).toEqual(new Set(['free', 'blocked', 'unknown']));
  });
});
