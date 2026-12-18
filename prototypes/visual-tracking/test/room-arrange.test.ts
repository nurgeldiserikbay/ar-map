import { describe, expect, it } from 'vitest';
import { FREE, OBSTACLE, OUTSIDE, type RoomGeometry, type Wall } from '../src/room-geometry.ts';
import { buildNavGrid, findPath } from '../src/room-nav.ts';
import { arrangePrompt, arrangeRoom, parseArrangeHints, type ArrangeItem, type ArrangePlacement } from '../src/room-arrange.ts';

const wall = (normal: [number, number], d: number, from: [number, number], to: [number, number]): Wall => ({ normal, d, from, to, yMin: 0, yMax: 2.5, points: 80, rmsM: 0.01 });

/**
 * Room x −2..2, z −2.5..2.5 (cells 0.1 m), four walls, all floor seen except
 * where `unseen` says; a real sofa x −0.5..0.5, z 1.6..2.4 against the far wall.
 */
function room(opts: { unseen?: (x: number, z: number) => boolean; sofa?: boolean } = {}): RoomGeometry {
  const cellM = 0.1, x0 = -2.2, z0 = -2.7, cols = 44, rows = 54;
  const cells = new Uint8Array(cols * rows);
  const sofa = opts.sofa ?? true;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = x0 + (i + 0.5) * cellM, z = z0 + (j + 0.5) * cellM;
      cells[j * cols + i] =
        Math.abs(x) > 2 || Math.abs(z) > 2.5 ? OUTSIDE : sofa && Math.abs(x) < 0.5 && z > 1.6 && z < 2.4 ? OBSTACLE : opts.unseen?.(x, z) ? 0 : FREE;
    }
  return {
    version: 'room-geometry-v0',
    points: { used: 900, total: 1000 },
    floor: { y: 0, points: 400 },
    ceiling: null,
    walls: [wall([1, 0], -2, [-2, -2.5], [-2, 2.5]), wall([-1, 0], -2, [2, -2.5], [2, 2.5]), wall([0, 1], -2.5, [-2, -2.5], [2, -2.5]), wall([0, -1], -2.5, [-2, 2.5], [2, 2.5])],
    obstacles: sofa ? [{ min: [-0.5, 0, 1.6], max: [0.5, 0.8, 2.4], points: 60 }] : [],
    grid: { cellM, x0, z0, cols, rows, cells },
  };
}

const items: ArrangeItem[] = [
  { id: 'wardrobe', size: [1.2, 2.0, 0.6], kind: 'wall', frontClearM: 0.6, tags: ['wardrobe'] },
  { id: 'bed', size: [1.4, 0.5, 2.0], kind: 'wall', tags: ['bed'] },
  { id: 'plant', size: [0.4, 1.2, 0.4], kind: 'corner', tags: ['plant'] },
  { id: 'table', size: [0.8, 0.75, 0.8], kind: 'center', tags: ['table'] },
  { id: 'petbed', size: [0.6, 0.2, 0.5], kind: 'floor', tags: ['pet'] },
];

/** Separating-axis overlap of two footprints (corner lists), with a gap. */
function overlap(a: [number, number][], b: [number, number][], gap = 0): boolean {
  for (const poly of [a, b])
    for (let k = 0; k < 4; k++) {
      const p = poly[k]!, q = poly[(k + 1) % 4]!;
      const ax = -(q[1] - p[1]), az = q[0] - p[0];
      const l = Math.hypot(ax, az);
      const proj = (c: [number, number][]) => c.map((v) => (v[0] * ax + v[1] * az) / l);
      const pa = proj(a), pb = proj(b);
      if (Math.max(...pa) + gap <= Math.min(...pb) || Math.max(...pb) + gap <= Math.min(...pa)) return false;
    }
  return true;
}

/** The room with the placed items as real furniture (for the nav grid). */
function withItems(g: RoomGeometry, placed: ArrangePlacement[]): RoomGeometry {
  const grid = g.grid!;
  const cells = new Uint8Array(grid.cells);
  for (let j = 0; j < grid.rows; j++)
    for (let i = 0; i < grid.cols; i++) {
      const x = grid.x0 + (i + 0.5) * grid.cellM, z = grid.z0 + (j + 0.5) * grid.cellM;
      const pt: [number, number][] = [[x - 0.05, z - 0.05], [x + 0.05, z - 0.05], [x + 0.05, z + 0.05], [x - 0.05, z + 0.05]];
      if (placed.some((p) => overlap(p.footprint, pt))) cells[j * grid.cols + i] = OBSTACLE;
    }
  return { ...g, grid: { ...grid, cells } };
}

function checkValid(g: RoomGeometry, placed: ArrangePlacement[]) {
  for (const p of placed) {
    for (const [x, z] of p.footprint)
      for (const w of g.walls) {
        // Walls are their seen part plus 0.3 m (segments).
        const ex = w.to[0] - w.from[0], ez = w.to[1] - w.from[1], len = Math.hypot(ex, ez);
        const t = ((x - w.from[0]) * ex + (z - w.from[1]) * ez) / len;
        if (t >= -0.3 && t <= len + 0.3) expect(w.normal[0] * x + w.normal[1] * z - w.d).toBeGreaterThanOrEqual(-1e-9);
      }
    for (const b of g.obstacles) {
      const box: [number, number][] = [[b.min[0], b.min[2]], [b.max[0], b.min[2]], [b.max[0], b.max[2]], [b.min[0], b.max[2]]];
      expect(overlap(p.footprint, box), `${p.id} on real furniture`).toBe(false);
    }
  }
  for (let a = 0; a < placed.length; a++)
    for (let b = a + 1; b < placed.length; b++) expect(overlap(placed[a]!.footprint, placed[b]!.footprint), `${placed[a]!.id} × ${placed[b]!.id}`).toBe(false);
}

describe('room arrangement', () => {
  const door: [number, number] = [0, -2.2];
  const window_: [number, number] = [1.6, 1.2];

  it('places every item in a roomy room, validly and sensibly', () => {
    const g = room();
    const r = arrangeRoom(g, items, { keepReachable: [door, window_] });
    expect(r.version).toBe('room-arrange-v0');
    expect(r.skipped).toEqual([]);
    expect(r.placed.map((p) => p.id).sort()).toEqual(items.map((i) => i.id).sort());
    checkValid(g, r.placed);
    const by = Object.fromEntries(r.placed.map((p) => [p.id, p]));
    // Wall items: back on a wall (gap 2 cm), front into the room.
    for (const id of ['wardrobe', 'bed']) {
      const p = by[id]!;
      expect(p.wall).not.toBeNull();
      const w = g.walls[p.wall!]!;
      const back = Math.min(...p.footprint.map(([x, z]) => w.normal[0] * x + w.normal[1] * z - w.d));
      expect(back).toBeCloseTo(0.02, 6);
      expect(Math.sin(p.yawRad) * w.normal[0] + Math.cos(p.yawRad) * w.normal[1]).toBeCloseTo(1, 6);
    }
    // The plant is in a corner: near two walls.
    const near = g.walls.filter((w) => Math.min(...by.plant!.footprint.map(([x, z]) => w.normal[0] * x + w.normal[1] * z - w.d)) < 0.05);
    expect(near.length).toBe(2);
    // The table is in the middle part of the free floor (the very middle would narrow the walkway between bed and wardrobe).
    expect(Math.hypot(by.table!.position[0], by.table!.position[2])).toBeLessThan(1.3);
    expect(Math.abs(by.table!.position[0])).toBeLessThan(0.3);
    // The pet bed is out of the way, near a wall.
    const petWall = Math.min(...g.walls.map((w) => Math.min(...by.petbed!.footprint.map(([x, z]) => w.normal[0] * x + w.normal[1] * z - w.d))));
    expect(petWall).toBeLessThan(0.45);
    // A person can still walk from the door to the window and to the table.
    const nav = buildNavGrid(withItems(g, r.placed), { agentRadiusM: 0.25, unknown: 'blocked' })!;
    expect(findPath(nav, door, window_)).not.toBeNull();
    expect(r.walkableM2.after).toBeLessThan(r.walkableM2.before);
    expect(r.walkableM2.after).toBeGreaterThan(4);
  });

  it('keeps the space in front of the wardrobe free', () => {
    const g = room();
    const r = arrangeRoom(g, items);
    const w = r.placed.find((p) => p.id === 'wardrobe')!;
    const fx = Math.sin(w.yawRad), fz = Math.cos(w.yawRad);
    const front: [number, number][] = [w.footprint[3]!, w.footprint[2]!, [w.footprint[2]![0] + fx * 0.6, w.footprint[2]![1] + fz * 0.6], [w.footprint[3]![0] + fx * 0.6, w.footprint[3]![1] + fz * 0.6]];
    for (const p of r.placed) if (p.id !== 'wardrobe') expect(overlap(front, p.footprint, -1e-6), p.id).toBe(false);
  });

  it('is deterministic', () => {
    expect(arrangeRoom(room(), items)).toEqual(arrangeRoom(room(), items));
  });

  it('never blocks the walkway: a corridor stays open, extra furniture is skipped', () => {
    // Narrow room 4 x 1.2 m with doors at both ends: anything in it but tiny items would cut it.
    const cellM = 0.1, x0 = -2.2, z0 = -0.8, cols = 44, rows = 16;
    const cells = new Uint8Array(cols * rows);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const x = x0 + (i + 0.5) * cellM, z = z0 + (j + 0.5) * cellM;
        cells[j * cols + i] = Math.abs(x) > 2 || Math.abs(z) > 0.6 ? OUTSIDE : FREE;
      }
    const g: RoomGeometry = {
      version: 'room-geometry-v0',
      points: { used: 100, total: 100 },
      floor: { y: 0, points: 100 },
      ceiling: null,
      walls: [wall([0, 1], -0.6, [-2, -0.6], [2, -0.6]), wall([0, -1], -0.6, [-2, 0.6], [2, 0.6])],
      obstacles: [],
      grid: { cellM, x0, z0, cols, rows, cells },
    };
    const many: ArrangeItem[] = [
      { id: 'shelf', size: [0.8, 1.8, 0.3], kind: 'wall' },
      { id: 'cabinet', size: [0.8, 1.0, 0.5], kind: 'wall' },
      { id: 'sofa', size: [2.0, 0.8, 0.9], kind: 'wall' },
    ];
    const r = arrangeRoom(g, many, { keepReachable: [[-1.9, 0], [1.9, 0]] });
    // The shelf fits (0.3 deep leaves 0.88 m); the second item on the other wall would narrow it below 0.6 m.
    expect(r.placed.map((p) => p.id)).toContain('shelf');
    expect(r.skipped.find((s) => s.id === 'sofa')?.reason).toBe('walkway');
    checkValid(g, r.placed);
    const nav = buildNavGrid(withItems(g, r.placed), { agentRadiusM: 0.25, unknown: 'blocked' })!;
    expect(findPath(nav, [-1.9, 0], [1.9, 0])).not.toBeNull();
  });

  it('says no-space when an item is bigger than the room and no-floor without a grid', () => {
    const r = arrangeRoom(room(), [{ id: 'piano', size: [5, 1.2, 1.5], kind: 'wall' }]);
    expect(r.skipped).toEqual([{ id: 'piano', reason: 'no-space' }]);
    const g = { ...room(), grid: null };
    expect(arrangeRoom(g, items).skipped.every((s) => s.reason === 'no-floor')).toBe(true);
  });

  it('keeps off floor it has not seen, as asked', () => {
    // The left half of the room was never looked at.
    const g = room({ unseen: (x) => x < 0 });
    const blocked = arrangeRoom(g, items, { unknown: 'blocked' });
    for (const p of blocked.placed) {
      expect(p.unknownShare).toBe(0);
      for (const [x] of p.footprint) expect(x).toBeGreaterThan(-0.1);
    }
    const avoid = arrangeRoom(g, items);
    for (const p of avoid.placed) expect(p.unknownShare).toBeLessThanOrEqual(0.5);
    checkValid(g, avoid.placed);
  });

  it('follows style hints: wall, near, face, skip, order', () => {
    const g = room();
    const chair: ArrangeItem = { id: 'chair', size: [0.5, 0.9, 0.5], kind: 'floor' };
    const r = arrangeRoom(g, [...items, chair], {
      hints: [
        { id: 'bed', wall: 0 },
        { id: 'chair', near: 'table', face: 'table' },
        { id: 'petbed', skip: true },
        { id: 'plant', order: 0 },
      ],
    });
    const by = Object.fromEntries(r.placed.map((p) => [p.id, p]));
    expect(by.bed!.wall).toBe(0);
    expect(r.skipped).toEqual([{ id: 'petbed', reason: 'skipped' }]);
    const t = by.table!, c = by.chair!;
    const d = Math.hypot(c.position[0] - t.position[0], c.position[2] - t.position[2]);
    expect(d).toBeLessThan(1.0);
    // The chair's front points at the table.
    const fx = Math.sin(c.yawRad), fz = Math.cos(c.yawRad);
    expect((fx * (t.position[0] - c.position[0]) + fz * (t.position[2] - c.position[2])) / d).toBeGreaterThan(0.99);
    checkValid(g, r.placed);
  });

  it('mirrors z and yaw for left-handed engines', () => {
    const rh = arrangeRoom(room(), items);
    const lh = arrangeRoom(room(), items, { handedness: 'lh' });
    expect(lh.placed.map((p) => p.id)).toEqual(rh.placed.map((p) => p.id));
    lh.placed.forEach((p, k) => {
      const q = rh.placed[k]!;
      expect(p.position[0]).toBe(q.position[0]);
      expect(p.position[2]).toBeCloseTo(-q.position[2], 12);
      // The front (sin, cos) mirrors in z: an engine model facing +Z still faces into the room.
      expect(Math.sin(p.yawRad)).toBeCloseTo(Math.sin(q.yawRad), 12);
      expect(Math.cos(p.yawRad)).toBeCloseTo(-Math.cos(q.yawRad), 12);
    });
  });
});

describe('harder rooms', () => {
  /** Rectangle room w × l (x ±w/2, z ±l/2), 0.1 m cells, four walls, all floor seen. */
  function box(w: number, l: number): RoomGeometry {
    const cellM = 0.1, x0 = -w / 2 - 0.2, z0 = -l / 2 - 0.2, cols = Math.round((w + 0.4) / cellM), rows = Math.round((l + 0.4) / cellM);
    const cells = new Uint8Array(cols * rows);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const x = x0 + (i + 0.5) * cellM, z = z0 + (j + 0.5) * cellM;
        cells[j * cols + i] = Math.abs(x) > w / 2 || Math.abs(z) > l / 2 ? OUTSIDE : FREE;
      }
    const h = w / 2, k = l / 2;
    return {
      version: 'room-geometry-v0',
      points: { used: 1, total: 1 },
      floor: { y: 0, points: 1 },
      ceiling: null,
      walls: [wall([1, 0], -h, [-h, -k], [-h, k]), wall([-1, 0], -h, [h, -k], [h, k]), wall([0, 1], -k, [-h, -k], [h, -k]), wall([0, -1], -k, [-h, k], [h, k])],
      obstacles: [],
      grid: { cellM, x0, z0, cols, rows, cells },
    };
  }

  it('uses both wings of an L-shaped room (walls are segments, not endless planes)', () => {
    // Wing A: x 0..4, z 0..3; wing B: x 0..2, z 3..6. The inner wall z = 3 (x 2..4) must not shut wing B.
    const cellM = 0.1, x0 = -0.2, z0 = -0.2, cols = 44, rows = 64;
    const cells = new Uint8Array(cols * rows);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const x = x0 + (i + 0.5) * cellM, z = z0 + (j + 0.5) * cellM;
        const inA = x > 0 && x < 4 && z > 0 && z < 3;
        const inB = x > 0 && x < 2 && z >= 3 && z < 6;
        cells[j * cols + i] = inA || inB ? FREE : OUTSIDE;
      }
    const g: RoomGeometry = {
      version: 'room-geometry-v0',
      points: { used: 1, total: 1 },
      floor: { y: 0, points: 1 },
      ceiling: null,
      walls: [
        wall([0, 1], 0, [0, 0], [4, 0]),
        wall([1, 0], 0, [0, 0], [0, 6]),
        wall([-1, 0], -4, [4, 0], [4, 3]),
        wall([0, -1], -3, [2, 3], [4, 3]),
        wall([-1, 0], -2, [2, 3], [2, 6]),
        wall([0, -1], -6, [0, 6], [2, 6]),
      ],
      obstacles: [],
      grid: { cellM, x0, z0, cols, rows, cells },
    };
    const set: ArrangeItem[] = [
      { id: 'bed', size: [1.4, 0.5, 2.0], kind: 'wall' },
      { id: 'wardrobe', size: [1.2, 2.0, 0.6], kind: 'wall', frontClearM: 0.6 },
      { id: 'desk', size: [1.0, 0.75, 0.5], kind: 'wall' },
      { id: 'plant', size: [0.4, 1.2, 0.4], kind: 'corner' },
      { id: 'lamp', size: [0.3, 1.6, 0.3], kind: 'corner' },
    ];
    const r = arrangeRoom(g, set, { keepReachable: [[3.5, 0.5], [1, 5.5]] });
    expect(r.skipped).toEqual([]);
    checkValid(g, r.placed);
    // Every footprint is on room floor, and wing B is used.
    for (const p of r.placed)
      for (const [x, z] of p.footprint) expect((x >= -1e-9 && x <= 4 && z >= -1e-9 && z <= 3) || (x >= -1e-9 && x <= 2 && z >= 3 - 1e-9 && z <= 6), p.id).toBe(true);
    expect(r.placed.some((p) => p.position[2] > 3.2)).toBe(true);
    // room-nav treats walls as endless planes; the outside cells bound this room, so walk it without the wall list.
    const nav = buildNavGrid({ ...withItems(g, r.placed), walls: [] }, { agentRadiusM: 0.25, unknown: 'blocked' })!;
    expect(findPath(nav, [3.5, 0.5], [1, 5.5])).not.toBeNull();
  });

  it('gives an item that did not fit a second chance in another order', () => {
    // 2.6 × 3.4 m: the shelf alone in the middle of a long wall (forced first) leaves no wall for the big bed;
    // bed first, then the shelf at the free end, fits both.
    const g = box(2.6, 3.4);
    const r = arrangeRoom(g, [{ id: 'shelf', size: [0.8, 1.6, 0.3], kind: 'wall' }, { id: 'bed', size: [2.4, 0.5, 2.3], kind: 'wall' }], { hints: [{ id: 'shelf', order: 0 }] });
    expect(r.skipped).toEqual([]);
    expect(r.placed.map((p) => p.id)).toEqual(['bed', 'shelf']);
    checkValid(g, r.placed);
  });

  it('keeps the first order when another order places no more', () => {
    // 2.6 × 2.6: the bed fills the room, so bed and shelf never fit together; the hinted order stays.
    const r = arrangeRoom(box(2.6, 2.6), [{ id: 'shelf', size: [0.8, 1.6, 0.3], kind: 'wall' }, { id: 'bed', size: [2.4, 0.5, 2.3], kind: 'wall' }], { hints: [{ id: 'shelf', order: 0 }] });
    expect(r.placed.map((p) => p.id)).toEqual(['shelf']);
    expect(r.skipped).toEqual([{ id: 'bed', reason: 'no-space' }]);
  });
});

describe('AI hints', () => {
  const g = room();

  it('describes the room and the items for the model', () => {
    const p = arrangePrompt(g, items, 'уютно, кровать у дальней стены');
    expect(p).toContain('wall 3: 4 m long');
    expect(p).toContain('real furniture 0: 1 x 0.8 m, 0.8 m high');
    expect(p).toContain('"wardrobe": 1.2 x 0.6 x 2, kind wall, tags: wardrobe');
    expect(p).toContain('Wish: уютно');
    expect(p).toContain('{"hints":');
  });

  it('keeps only valid hints from a model answer', () => {
    const answer = 'Here you go:\n```json\n{"hints":[{"id":"bed","wall":3,"kind":"wall"},{"id":"ghost","wall":1},{"id":"plant","wall":9,"near":"bed"},{"id":"table","kind":"sofa","face":"table"},{"id":"bed","skip":true}]}\n```';
    const { hints, warnings } = parseArrangeHints(answer, items, g);
    expect(hints).toEqual([{ id: 'bed', wall: 3, kind: 'wall' }, { id: 'plant', near: 'bed' }, { id: 'table' }]);
    expect(warnings).toEqual(['unknown item "ghost"', 'plant: no such wall', 'table: bad kind', 'table: bad face', 'bed: repeated, first kept']);
    expect(parseArrangeHints('sorry, I cannot', items, g)).toEqual({ hints: [], warnings: ['no JSON with a "hints" array'] });
  });

  it('a bad model answer cannot break the geometry', () => {
    const { hints } = parseArrangeHints('{"hints":[{"id":"bed","kind":"center"},{"id":"wardrobe","kind":"center"},{"id":"table","kind":"wall","wall":2}]}', items, g);
    const r = arrangeRoom(g, items, { hints, keepReachable: [[0, -2.2], [1.6, 1.2]] });
    checkValid(g, r.placed);
    const nav = buildNavGrid(withItems(g, r.placed), { agentRadiusM: 0.25, unknown: 'blocked' })!;
    expect(findPath(nav, [0, -2.2], [1.6, 1.2])).not.toBeNull();
  });
});
