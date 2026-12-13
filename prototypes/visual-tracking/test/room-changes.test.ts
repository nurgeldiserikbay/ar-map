import { describe, expect, it } from 'vitest';
import { FREE, OBSTACLE, type RoomGeometry } from '../src/room-geometry.ts';
import { roomChanges } from '../src/room-changes.ts';

type Box = [number, number, number, number]; // x0, z0, x1, z1
function room(boxes: Box[], opts: { x0?: number; unseen?: Box } = {}): RoomGeometry {
  const cellM = 0.1;
  const x0 = opts.x0 ?? -2;
  const cols = 40;
  const rows = 40;
  const cells = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = x0 + (i + 0.5) * cellM;
      const z = -2 + (j + 0.5) * cellM;
      const inside = (b: Box) => x > b[0] && x < b[2] && z > b[1] && z < b[3];
      cells[j * cols + i] = opts.unseen && inside(opts.unseen) ? 0 : boxes.some(inside) ? OBSTACLE : FREE;
    }
  return { version: 'room-geometry-v0', points: { used: 1, total: 1 }, floor: { y: 0, points: 1 }, ceiling: null, walls: [], obstacles: [], grid: { cellM, x0, z0: -2, cols, rows, cells } };
}

describe('room changes', () => {
  const sofa: Box = [-1.5, -1.5, -0.7, -0.6];
  const chair: Box = [0.5, 0.5, 0.9, 0.9];

  it('nothing changed: no changes', () => {
    const c = roomChanges(room([sofa, chair]), room([sofa, chair]))!;
    expect(c.appeared.length + c.removed.length + c.moved.length).toBe(0);
    expect(c.comparedShare).toBeCloseTo(1);
  });

  it('finds a moved sofa, a new box and a chair taken away', () => {
    const movedSofa: Box = [0.4, -1.5, 1.2, -0.6];
    const box: Box = [-1.8, 0.6, -1.0, 1.6]; // much bigger than the chair: not the chair moved
    const c = roomChanges(room([sofa, chair]), room([movedSofa, box]))!;
    expect(c.moved.length).toBe(1);
    expect(c.moved[0]!.distanceM).toBeCloseTo(1.9, 1);
    expect(c.appeared.length).toBe(1);
    expect(c.appeared[0]!.min[0]).toBeCloseTo(-1.8, 1);
    expect(c.removed.length).toBe(1);
    expect(c.removed[0]!.areaM2).toBeCloseTo(0.16, 2);
  });

  it('works across grids with different extents and ignores unseen floor and specks', () => {
    const speck: Box = [1.0, 1.0, 1.1, 1.1];
    const c = roomChanges(room([sofa]), room([speck], { x0: -1.9, unseen: [-1.6, -1.6, -0.6, -0.5] }))!;
    expect(c.appeared.length + c.removed.length + c.moved.length).toBe(0);
    expect(c.comparedShare).toBeLessThan(0.95);
    expect(roomChanges(room([]), { ...room([]), grid: null })).toBeNull();
  });
});
