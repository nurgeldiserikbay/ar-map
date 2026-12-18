/**
 * Golden vectors for engine ports of room arrangement (Unity C#: sdk/unity CoreTests
 * RoomArrangeVectorTests). Two rooms (room-geometry-v0 JSON form), item lists, options and
 * the expected result. Regenerate after an intended change:
 * UPDATE_VECTORS=1 npx vitest run test/room-arrange-vectors.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FREE, OBSTACLE, OUTSIDE, type RoomGeometry, type Wall } from '../src/room-geometry.ts';
import { arrangePrompt, arrangeRoom, parseArrangeHints, type ArrangeItem, type ArrangeOptions } from '../src/room-arrange.ts';

const FILE = join(import.meta.dirname, '..', '..', '..', 'sdk', 'vectors', 'room-arrange-v0.json');
const wall = (normal: [number, number], d: number, from: [number, number], to: [number, number]): Wall => ({ normal, d, from, to, yMin: 0.1, yMax: 2.3, points: 100, rmsM: 0.01 });

/** Rectangular room 4 x 5 m, 0.1 m cells, a sofa at the far wall, the left strip not seen. */
function bedroom(): RoomGeometry {
  const cellM = 0.1, x0 = -2.2, z0 = -2.7, cols = 44, rows = 54;
  const cells = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = x0 + (i + 0.5) * cellM, z = z0 + (j + 0.5) * cellM;
      cells[j * cols + i] = Math.abs(x) > 2 || Math.abs(z) > 2.5 ? OUTSIDE : Math.abs(x) < 0.5 && z > 1.6 && z < 2.4 ? OBSTACLE : x < -1.6 && z > 0 ? 0 : FREE;
    }
  return {
    version: 'room-geometry-v0',
    points: { used: 900, total: 1000 },
    floor: { y: 0.01, points: 400 },
    ceiling: null,
    walls: [wall([1, 0], -2, [-2, -2.5], [-2, 2.5]), wall([-1, 0], -2, [2, -2.5], [2, 2.5]), wall([0, 1], -2.5, [-2, -2.5], [2, -2.5]), wall([0, -1], -2.5, [-2, 2.5], [2, 2.5])],
    obstacles: [{ min: [-0.5, 0, 1.6], max: [0.5, 0.8, 2.4], points: 60 }],
    grid: { cellM, x0, z0, cols, rows, cells },
  };
}

/** The room of room-geometry-v0.json: coarse 0.25 m cells, a diagonal wall, unseen strip at the back. */
function coarse(): RoomGeometry {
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
    walls: [wall([-1, 0], -3, [3, -4], [3, 3]), wall([0, 1], -4, [-3, -4], [3, -4]), wall([Math.SQRT1_2, Math.SQRT1_2], -Math.SQRT2 * 2, [-3, -1], [-1, -3])],
    obstacles: [{ min: [1, 0, -2], max: [2, 0.8, -1], points: 50 }, { min: [-1, 0.6, 1], max: [-0.5, 0.65, 1.4], points: 9 }],
    grid: { cellM, x0, z0, cols, rows, cells },
  };
}

/** L-shaped: wing x 0..4, z 0..3 and wing x 0..2, z 3..6 (walls are segments). */
function lroom(): RoomGeometry {
  const cellM = 0.1, x0 = -0.2, z0 = -0.2, cols = 44, rows = 64;
  const cells = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = x0 + (i + 0.5) * cellM, z = z0 + (j + 0.5) * cellM;
      cells[j * cols + i] = (x > 0 && x < 4 && z > 0 && z < 3) || (x > 0 && x < 2 && z >= 3 && z < 6) ? FREE : OUTSIDE;
    }
  return {
    version: 'room-geometry-v0',
    points: { used: 1, total: 1 },
    floor: { y: 0, points: 1 },
    ceiling: null,
    walls: [wall([0, 1], 0, [0, 0], [4, 0]), wall([1, 0], 0, [0, 0], [0, 6]), wall([-1, 0], -4, [4, 0], [4, 3]), wall([0, -1], -3, [2, 3], [4, 3]), wall([-1, 0], -2, [2, 3], [2, 6]), wall([0, -1], -6, [0, 6], [2, 6])],
    obstacles: [],
    grid: { cellM, x0, z0, cols, rows, cells },
  };
}

/** 2.6 × 3.4 m box: a bed only fits when it goes before the shelf. */
function small(): RoomGeometry {
  const cellM = 0.1, x0 = -1.5, z0 = -1.9, cols = 30, rows = 38;
  const cells = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = x0 + (i + 0.5) * cellM, z = z0 + (j + 0.5) * cellM;
      cells[j * cols + i] = Math.abs(x) > 1.3 || Math.abs(z) > 1.7 ? OUTSIDE : FREE;
    }
  return {
    version: 'room-geometry-v0',
    points: { used: 1, total: 1 },
    floor: { y: 0, points: 1 },
    ceiling: null,
    walls: [wall([1, 0], -1.3, [-1.3, -1.7], [-1.3, 1.7]), wall([-1, 0], -1.3, [1.3, -1.7], [1.3, 1.7]), wall([0, 1], -1.7, [-1.3, -1.7], [1.3, -1.7]), wall([0, -1], -1.7, [-1.3, 1.7], [1.3, 1.7])],
    obstacles: [],
    grid: { cellM, x0, z0, cols, rows, cells },
  };
}

const items: ArrangeItem[] = [
  { id: 'wardrobe', size: [1.2, 2.0, 0.6], kind: 'wall', frontClearM: 0.6 },
  { id: 'bed', size: [1.4, 0.5, 2.0], kind: 'wall' },
  { id: 'plant', size: [0.4, 1.2, 0.4], kind: 'corner' },
  { id: 'table', size: [0.8, 0.75, 0.8], kind: 'center' },
  { id: 'chair', size: [0.5, 0.9, 0.5] },
  { id: 'petbed', size: [0.6, 0.2, 0.5], kind: 'floor', priority: -1 },
  { id: 'lamp', size: [0.3, 1.6, 0.3], kind: 'corner' },
  { id: 'piano', size: [5, 1.2, 1.5], kind: 'wall' },
];

const cases: { name: string; room: 'bedroom' | 'coarse' | 'lroom' | 'small'; options: ArrangeOptions; items?: ArrangeItem[] }[] = [
  { name: 'bedroom-default', room: 'bedroom', options: { keepReachable: [[0, -2.2], [1.6, 1.2]] } },
  { name: 'bedroom-lh-blocked', room: 'bedroom', options: { unknown: 'blocked', handedness: 'lh', walkwayM: 0.7 } },
  {
    name: 'bedroom-hints',
    room: 'bedroom',
    options: { hints: [{ id: 'bed', wall: 0 }, { id: 'chair', near: 'table', face: 'table' }, { id: 'petbed', skip: true }, { id: 'plant', order: 0, kind: 'wall', wall: 2 }] },
  },
  { name: 'coarse-default', room: 'coarse', options: {} },
  { name: 'lroom-lh', room: 'lroom', options: { keepReachable: [[3.5, 0.5], [1, 5.5]], handedness: 'lh' } },
  {
    name: 'small-retry',
    room: 'small',
    options: { hints: [{ id: 'shelf', order: 0 }] },
    items: [{ id: 'shelf', size: [0.8, 1.6, 0.3], kind: 'wall' }, { id: 'bed', size: [2.4, 0.5, 2.3], kind: 'wall' }, { id: 'piano', size: [5, 1.2, 1.5], kind: 'wall' }],
  },
  { name: 'coarse-allow-lh', room: 'coarse', options: { unknown: 'allow', handedness: 'lh', spacingM: 0.1, wallGapM: 0.05, stepM: 0.2, pickBest: 3 } },
];

const answers = [
  'Sure!\n```json\n{"hints":[{"id":"bed","wall":3,"kind":"wall"},{"id":"ghost","wall":1},{"id":5},{"wall":0},{"id":"plant","wall":9,"near":"bed"},{"id":"table","kind":"sofa","face":"table","order":2},{"id":"chair","near":"table","face":"table","skip":false},{"id":"bed","skip":true},{"id":"lamp","skip":"yes","order":"1"},7]}\n```',
  'no json here',
  '{"hints": "none"}',
  '{"hints":[{"id":"petbed","kind":"floor","wall":1.5,"near":null}]} trailing',
];

const r = (x: number) => Math.round(x * 1e9) / 1e9 + 0;
const deep = (v: unknown): unknown => (typeof v === 'number' ? r(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);
const json = (g: RoomGeometry) => ({ ...g, grid: { ...g.grid!, cells: [...g.grid!.cells] } });

function build() {
  const rooms = { bedroom: bedroom(), coarse: coarse(), lroom: lroom(), small: small() };
  return deep({
    version: 'room-arrange-v0-vectors-2',
    rooms: { bedroom: json(rooms.bedroom), coarse: json(rooms.coarse), lroom: json(rooms.lroom), small: json(rooms.small) },
    items,
    cases: cases.map((c) => ({ ...c, expected: arrangeRoom(rooms[c.room], c.items ?? items, c.options) })),
    prompts: (['bedroom', 'coarse'] as const).map((room) => ({ room, style: room === 'bedroom' ? 'уютно, кровать у окна' : '', expected: arrangePrompt(rooms[room], items, room === 'bedroom' ? 'уютно, кровать у окна' : '') })),
    answers: answers.map((text) => ({ text, expected: parseArrangeHints(text, items, rooms.bedroom) })),
  });
}

describe('room-arrange-v0 golden vectors', () => {
  it('match the committed file (sdk/vectors/room-arrange-v0.json)', () => {
    const now = build();
    if (process.env.UPDATE_VECTORS) writeFileSync(FILE, JSON.stringify(now, null, 1) + '\n');
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
    // Every case places something and skips something (the piano never fits).
    for (const c of (now as { cases: { expected: { placed: unknown[]; skipped: { id: string }[] } }[] }).cases) {
      expect(c.expected.placed.length).toBeGreaterThanOrEqual(2);
      expect(c.expected.skipped.some((s) => s.id === 'piano')).toBe(true);
    }
  });
});
