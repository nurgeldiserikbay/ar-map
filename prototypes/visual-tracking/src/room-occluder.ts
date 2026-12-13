/**
 * Occluder mesh from room geometry: real walls and furniture as one invisible
 * mesh that an engine draws first, writing only depth. Virtual objects behind
 * a real sofa or wall are then hidden and the camera picture shows through.
 *
 * Pure geometry, engine-free. Positions are in the ar-map map frame
 * (right-handed, +Y up) or, with handedness 'lh', in a left-handed engine
 * frame (z flipped, as sdk/web engine-frames vecToEngine). Triangles are not
 * meant to be culled: draw the mesh double-sided (back-face culling off),
 * colour writes off, before everything else.
 *
 * Harvested from the owner's Virtual World game (room occlusion, 2026-12-13)
 * and made generic.
 */
import type { RoomGeometry } from './room-geometry.ts';

export interface OccluderOptions {
  /** Walls are pushed back this far, m: a wall seen a few cm too close must not cut an object standing by it. Default 0.06. */
  wallBackoffM?: number;
  /** Obstacle boxes shrink this much on each side, m, for the same reason. Default 0.03. */
  obstacleShrinkM?: number;
  /** Wall height above the floor when no ceiling was seen, m. Default 2.5. */
  wallTopM?: number;
  /** 'rh' (default): map frame. 'lh': z flipped for left-handed engines (Babylon default, Unity). */
  handedness?: 'rh' | 'lh';
}

export interface OccluderMesh {
  /** x, y, z per vertex. */
  positions: Float32Array;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
  walls: number;
  boxes: number;
}

export function roomOccluderMesh(g: RoomGeometry, o: OccluderOptions = {}): OccluderMesh {
  const backoff = o.wallBackoffM ?? 0.06;
  const shrink = o.obstacleShrinkM ?? 0.03;
  const zs = o.handedness === 'lh' ? -1 : 1;
  const positions: number[] = [];
  const indices: number[] = [];
  const floor = g.floor?.y ?? 0;
  const top = g.ceiling ? g.ceiling.y : floor + (o.wallTopM ?? 2.5);
  const v = (x: number, y: number, z: number): number => {
    positions.push(x, y, zs * z);
    return positions.length / 3 - 1;
  };
  const quad = (a: number, b: number, c: number, d: number) => indices.push(a, b, c, a, c, d);
  let walls = 0;
  for (const w of g.walls) {
    const bx = -w.normal[0] * backoff;
    const bz = -w.normal[1] * backoff;
    const ax = w.from[0] + bx;
    const az = w.from[1] + bz;
    const cx = w.to[0] + bx;
    const cz = w.to[1] + bz;
    quad(v(ax, floor, az), v(cx, floor, cz), v(cx, top, cz), v(ax, top, az));
    walls++;
  }
  let boxes = 0;
  for (const b of g.obstacles) {
    const x0 = b.min[0] + shrink;
    const x1 = b.max[0] - shrink;
    const z0 = b.min[2] + shrink;
    const z1 = b.max[2] - shrink;
    const y1 = b.max[1] - shrink;
    if (!(x1 > x0 && z1 > z0 && y1 > floor)) continue;
    const c = [
      v(x0, floor, z0), v(x1, floor, z0), v(x1, floor, z1), v(x0, floor, z1),
      v(x0, y1, z0), v(x1, y1, z0), v(x1, y1, z1), v(x0, y1, z1),
    ] as const;
    quad(c[4], c[5], c[6], c[7]); // top
    quad(c[0], c[1], c[5], c[4]);
    quad(c[1], c[2], c[6], c[5]);
    quad(c[2], c[3], c[7], c[6]);
    quad(c[3], c[0], c[4], c[7]);
    boxes++;
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), walls, boxes };
}
