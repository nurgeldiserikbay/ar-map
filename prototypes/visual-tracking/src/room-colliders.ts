/**
 * Physics colliders from room geometry: the real floor, walls and furniture as
 * plain boxes that any engine can make into static colliders (Babylon/Havok,
 * Unity PhysX, cannon, Rapier...). Virtual objects then fall onto the real
 * floor, bounce off real walls and stop at a real sofa.
 *
 * Boxes (not a triangle mesh) because every physics engine has a cheap, stable
 * box collider, and walls/furniture in room-geometry-v0 already are boxes.
 * Engine-free; positions in the ar-map map frame (RH, +Y up) or, with
 * handedness 'lh', in a left-handed engine frame (z flipped, as sdk/web
 * engine-frames vecToEngine; rotations as quatToEngine).
 */
import type { RoomGeometry } from './room-geometry.ts';
import type { Vec3 } from './geometry.ts';

export interface ColliderOptions {
  /** Wall and floor slab thickness, m (behind the surface, outside the room). Default 0.2. */
  thicknessM?: number;
  /** Walls extend this far past their seen ends, m (corners close). Default 0.15. */
  wallExtendM?: number;
  /** Obstacle boxes grow this much on each side, m: objects must not sink into a real sofa. Default 0.02. */
  obstacleGrowM?: number;
  /** Wall height above the floor when no ceiling was seen, m. Default 2.5. */
  wallTopM?: number;
  /** Margin of the floor slab past the walls / obstacles seen, m. Default 1. */
  floorMarginM?: number;
  /** 'rh' (default): map frame. 'lh': z flipped for left-handed engines (Babylon default, Unity). */
  handedness?: 'rh' | 'lh';
}

export interface BoxCollider {
  kind: 'floor' | 'wall' | 'obstacle' | 'ceiling';
  center: Vec3;
  /** Half sizes along the box's own x (length), y (height), z (depth). */
  halfExtents: Vec3;
  /** Rotation about +Y, radians, in the output frame: local +x maps to (cos, 0, −sin). */
  yawRad: number;
  /** The same rotation as a quaternion (x, y, z, w). */
  rotation: [number, number, number, number];
}

export function roomColliders(g: RoomGeometry, o: ColliderOptions = {}): BoxCollider[] {
  const th = o.thicknessM ?? 0.2;
  const ext = o.wallExtendM ?? 0.15;
  const grow = o.obstacleGrowM ?? 0.02;
  const margin = o.floorMarginM ?? 1;
  const zs = o.handedness === 'lh' ? -1 : 1;
  const floorY = g.floor?.y ?? 0;
  const topY = g.ceiling ? g.ceiling.y : floorY + (o.wallTopM ?? 2.5);
  const out: BoxCollider[] = [];
  const box = (kind: BoxCollider['kind'], c: Vec3, h: Vec3, yaw: number) => {
    const y = zs * yaw;
    out.push({ kind, center: [c[0], c[1], zs * c[2]], halfExtents: h, yawRad: y, rotation: [0, Math.sin(y / 2), 0, Math.cos(y / 2)] });
  };

  // Extent of what was seen, for the floor and ceiling slabs.
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const take = (x: number, z: number) => {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  };
  for (const w of g.walls) {
    take(w.from[0], w.from[1]);
    take(w.to[0], w.to[1]);
  }
  for (const b of g.obstacles) {
    take(b.min[0], b.min[2]);
    take(b.max[0], b.max[2]);
  }
  if (g.grid) {
    take(g.grid.x0, g.grid.z0);
    take(g.grid.x0 + g.grid.cols * g.grid.cellM, g.grid.z0 + g.grid.rows * g.grid.cellM);
  }
  if (!Number.isFinite(x0)) {
    x0 = z0 = -2;
    x1 = z1 = 2;
  }
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const hx = (x1 - x0) / 2 + margin;
  const hz = (z1 - z0) / 2 + margin;
  if (g.floor) box('floor', [cx, floorY - th / 2, cz], [hx, th / 2, hz], 0);
  if (g.ceiling) box('ceiling', [cx, g.ceiling.y + th / 2, cz], [hx, th / 2, hz], 0);

  for (const w of g.walls) {
    const dx = w.to[0] - w.from[0];
    const dz = w.to[1] - w.from[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    // Centre of the seen part, moved onto the plane, then half a thickness outwards (away from the room).
    const mx = (w.from[0] + w.to[0]) / 2;
    const mz = (w.from[1] + w.to[1]) / 2;
    const off = w.normal[0] * mx + w.normal[1] * mz - w.d;
    const px = mx - off * w.normal[0] - (th / 2) * w.normal[0];
    const pz = mz - off * w.normal[1] - (th / 2) * w.normal[1];
    const yaw = Math.atan2(-dz / len, dx / len);
    box('wall', [px, (floorY + topY) / 2, pz], [len / 2 + ext, (topY - floorY) / 2, th / 2], yaw);
  }

  for (const b of g.obstacles) {
    const lo: Vec3 = [b.min[0] - grow, Math.max(floorY, b.min[1] - grow), b.min[2] - grow];
    const hi: Vec3 = [b.max[0] + grow, b.max[1] + grow, b.max[2] + grow];
    box('obstacle', [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], [(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 2], 0);
  }
  return out;
}

/** Is a point inside a box collider (same frame as the collider)? For tests and simple engines. */
export function insideBox(b: BoxCollider, p: Vec3): boolean {
  const dx = p[0] - b.center[0];
  const dy = p[1] - b.center[1];
  const dz = p[2] - b.center[2];
  // Undo the yaw: local x = (cos, 0, −sin), local z = (sin, 0, cos).
  const c = Math.cos(b.yawRad);
  const s = Math.sin(b.yawRad);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.abs(lx) <= b.halfExtents[0] && Math.abs(dy) <= b.halfExtents[1] && Math.abs(lz) <= b.halfExtents[2];
}
