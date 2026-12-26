/**
 * SYNTHETIC scenes rendered by ray casting: a room of textured planes, printed
 * ArUco markers, optional moving boxes. Exact geometry, so every tracked pose
 * has ground truth. Images are rendered at full resolution with one ray per
 * pixel (pixel centres at integer coordinates); the tracker downsamples them
 * (2×2 box), which acts as supersampling.
 *
 * Not a substitute for real camera data: no rolling shutter, no lens
 * distortion, no auto-exposure, ideal pinhole. Results from it are labelled
 * synthetic everywhere.
 */
import { markerGrid } from '../../marker-core/src/detector.ts';
import type { Intrinsics } from '../src/camera.ts';
import { mT, mvec, vdot, vscale, type Rt, type Vec3 } from '../src/geometry.ts';

export type Texture = (a: number, b: number) => number;

export interface Quad {
  /** Corner of the quad. */
  origin: Vec3;
  /** Unit edge directions; normal = u × v. */
  u: Vec3;
  v: Vec3;
  /** Extent along u and v, metres. */
  su: number;
  sv: number;
  tex: Texture;
  /** Time-dependent translation (seconds → metres) for moving objects. */
  motion?: (t: number) => Vec3;
  /** Small depth bias so decals (markers) win over the plane they lie on. */
  bias?: number;
}

export interface Scene {
  quads: Quad[];
  background: number;
}

function hash2(i: number, j: number, seed: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Multi-scale random tiles: many corners at several scales, like a cluttered room. */
export function tilesTexture(seed: number, base = 0.31, contrast = 1): Texture {
  const s1 = base;
  const s2 = base * 0.37;
  const s3 = base * 0.14;
  return (a, b) => {
    const v =
      0.45 * hash2(Math.floor(a / s1), Math.floor(b / s1), seed) +
      0.35 * hash2(Math.floor(a / s2), Math.floor(b / s2), seed + 1) +
      0.2 * hash2(Math.floor(a / s3), Math.floor(b / s3), seed + 2);
    return 128 + (v - 0.5) * 2 * 100 * contrast;
  };
}

export const flatTexture = (g: number): Texture => () => g;

const quad = (origin: Vec3, u: Vec3, v: Vec3, su: number, sv: number, tex: Texture, extra: Partial<Quad> = {}): Quad => ({ origin, u, v, su, sv, tex, ...extra });

export interface RoomOptions {
  seed?: number;
  /** 'textured' (default), 'flat' (uniform planes: low texture), 'floor-only' (texture on the floor only: planar scene). */
  texture?: 'textured' | 'flat' | 'floor-only';
  halfX?: number;
  /** Left and right walls get the same texture (a repeated pattern: false loop-closure bait). */
  twinWalls?: boolean;
  zMin?: number;
  zMax?: number;
  height?: number;
}

/** Closed room around the origin: floor y = 0, ceiling, four walls. */
export function room(o: RoomOptions = {}): Quad[] {
  const seed = o.seed ?? 1;
  const hx = o.halfX ?? 3;
  const z0 = o.zMin ?? -4;
  const z1 = o.zMax ?? 3;
  const H = o.height ?? 2.6;
  const kind = o.texture ?? 'textured';
  const t = (k: number, flat: number) => (kind === 'textured' || (kind === 'floor-only' && k === 0) ? tilesTexture(seed * 10 + k) : flatTexture(flat));
  return [
    quad([-hx, 0, z0], [1, 0, 0], [0, 0, 1], 2 * hx, z1 - z0, t(0, 110)), // floor (normal −Y·… oriented by intersection only)
    quad([-hx, H, z0], [1, 0, 0], [0, 0, 1], 2 * hx, z1 - z0, t(1, 170)), // ceiling
    quad([-hx, 0, z0], [1, 0, 0], [0, 1, 0], 2 * hx, H, t(2, 140)), // back wall (−Z)
    quad([-hx, 0, z1], [1, 0, 0], [0, 1, 0], 2 * hx, H, t(3, 135)), // front wall (+Z)
    quad([-hx, 0, z0], [0, 0, 1], [0, 1, 0], z1 - z0, H, o.twinWalls ? t(5, 145) : t(4, 150)), // left wall (−X)
    quad([hx, 0, z0], [0, 0, 1], [0, 1, 0], z1 - z0, H, t(5, 145)), // right wall (+X)
  ];
}

export interface StreetOptions {
  seed?: number;
  /** Half width between the facades, metres. */
  halfX?: number;
  zMin?: number;
  zMax?: number;
  /** Facade height, metres. */
  height?: number;
  /** Street going uphill towards zMin: flat for z ≥ slopeFromZ, then rising at this angle, degrees. */
  slopeDeg?: number;
  slopeFromZ?: number;
}

/** Ground height of street(o) at z (0 on the flat part). */
export function streetGround(o: StreetOptions, z: number): number {
  const from = o.slopeFromZ ?? -2;
  return o.slopeDeg && z < from ? Math.tan((o.slopeDeg * Math.PI) / 180) * (from - z) : 0;
}

/**
 * Outdoor street: paving (coarser tiles than a room floor), two building
 * facades and a far building closing the street at zMin. No ceiling: rays
 * above the roofs and behind zMax hit nothing and get the scene background
 * (a uniform sky, no features). Parked "cars" are static boxes.
 */
export function street(o: StreetOptions = {}): Quad[] {
  const seed = o.seed ?? 21;
  const hx = o.halfX ?? 5;
  const z0 = o.zMin ?? -40;
  const z1 = o.zMax ?? 6;
  const H = o.height ?? 10;
  const still = () => [0, 0, 0] as Vec3;
  const from = o.slopeFromZ ?? -2;
  const paving: Quad[] = o.slopeDeg
    ? (() => {
        const rise = streetGround(o, z0);
        const len = Math.hypot(from - z0, rise);
        return [
          quad([-hx, 0, from], [1, 0, 0], [0, 0, 1], 2 * hx, z1 - from, tilesTexture(seed * 10, 0.45)), // flat part
          quad([-hx, rise, z0], [1, 0, 0], [0, -rise / len, (from - z0) / len], 2 * hx, len, tilesTexture(seed * 10 + 6, 0.45)), // uphill part
        ];
      })()
    : [quad([-hx, 0, z0], [1, 0, 0], [0, 0, 1], 2 * hx, z1 - z0, tilesTexture(seed * 10, 0.45))];
  const g = (z: number) => streetGround(o, z);
  return [
    ...paving,
    quad([-hx, 0, z0], [0, 0, 1], [0, 1, 0], z1 - z0, H, tilesTexture(seed * 10 + 1, 0.9)), // left facade (−X)
    quad([hx, 0, z0], [0, 0, 1], [0, 1, 0], z1 - z0, H, tilesTexture(seed * 10 + 2, 0.9)), // right facade (+X)
    quad([-hx, 0, z0], [1, 0, 0], [0, 1, 0], 2 * hx, H * 1.4, tilesTexture(seed * 10 + 3, 1.2)), // far building
    ...movingBox([-4.6, g(-4.8), -9], [1.8, 1.4, 4.2], seed * 10 + 4, still),
    ...movingBox([3.0, g(-12.6), -17], [1.8, 1.5, 4.4], seed * 10 + 5, still),
  ];
}

/**
 * Printed marker lying on the floor centred at (x, z), the marker's own +X
 * along map +X rotated by `yaw` about +Y, top of the page towards −Z (the map
 * frame convention of src/marker.ts). Includes a two-module white margin.
 */
export function floorMarker(id: number, sizeM: number, x = 0, z = 0, yaw = 0): Quad {
  const grid = markerGrid(id);
  const n = grid.length;
  const mod = sizeM / n;
  const quiet = 2 * mod; // white margin of the printout (2 modules)
  const full = sizeM + 2 * quiet;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // Rotation about +Y by yaw: X → (c, 0, −s), Z → (s, 0, c).
  const u: Vec3 = [c, 0, -s];
  const v: Vec3 = [s, 0, c];
  const origin: Vec3 = [x - (full / 2) * (u[0] + v[0]), 0, z - (full / 2) * (u[2] + v[2])];
  const tex: Texture = (a, b) => {
    const col = Math.floor((a - quiet) / mod);
    const row = Math.floor((b - quiet) / mod);
    if (col < 0 || row < 0 || col >= n || row >= n) return 235;
    return grid[row]![col] ? 235 : 20;
  };
  return quad(origin, u, v, full, full, tex, { bias: 1e-3 });
}

/** The same scene with sharp stripes of shadow on every surface (43 % of every `period` metres) that leave `gain` of the light. */
export function shadowStripes(s: Scene, gain: number, period = 1.4): Scene {
  const f = (x: number) => x - Math.floor(x);
  return { ...s, quads: s.quads.map((q, i) => ({ ...q, tex: (a, b) => q.tex(a, b) * (f((a * 0.9 + b * 1.3 + i * 0.4) / period) < 0.43 ? gain : 1) })) };
}

/** The same scene in `gain` times the light. The sensor noise is added after it (RenderOptions.noise): a dim room is a noisier one. */
export function dimScene(s: Scene, gain: number): Scene {
  return { ...s, background: s.background * gain, quads: s.quads.map((q) => ({ ...q, tex: (a, b) => q.tex(a, b) * gain })) };
}

/** Axis-aligned textured box (5 visible faces) moving with `motion`. */
export function movingBox(min: Vec3, size: Vec3, seed: number, motion: (t: number) => Vec3): Quad[] {
  const [x, y, z] = min;
  const [a, b, c] = size;
  const tex = tilesTexture(seed, 0.12);
  return [
    quad([x, y, z + c], [1, 0, 0], [0, 1, 0], a, b, tex, { motion, bias: 1e-3 }),
    quad([x, y, z], [1, 0, 0], [0, 1, 0], a, b, tex, { motion, bias: 1e-3 }),
    quad([x, y, z], [0, 0, 1], [0, 1, 0], c, b, tex, { motion, bias: 1e-3 }),
    quad([x + a, y, z], [0, 0, 1], [0, 1, 0], c, b, tex, { motion, bias: 1e-3 }),
    quad([x, y + b, z], [1, 0, 0], [0, 0, 1], a, c, tex, { motion, bias: 1e-3 }),
  ];
}

export interface RenderOptions {
  /** Seconds (for moving objects). */
  t?: number;
  /** Per-pixel Gaussian noise σ, grey levels. */
  noise?: number;
  rng?: () => number;
}

/** Grey image (Uint8, row-major) of the scene seen by a pinhole camera cam_from_world (CV axes). */
export function renderGray(K: Intrinsics, camFromWorld: Rt, scene: Scene, o: RenderOptions = {}): Uint8ClampedArray {
  const W = K.width;
  const H = K.height;
  const out = new Uint8ClampedArray(W * H);
  const Rwc = mT(camFromWorld.R);
  const C = vscale(mvec(Rwc, camFromWorld.t), -1);
  const t = o.t ?? 0;
  const qs = scene.quads.map((q) => {
    const off = q.motion ? q.motion(t) : [0, 0, 0];
    const org: Vec3 = [q.origin[0] + off[0]!, q.origin[1] + off[1]!, q.origin[2] + off[2]!];
    const n: Vec3 = [q.u[1] * q.v[2] - q.u[2] * q.v[1], q.u[2] * q.v[0] - q.u[0] * q.v[2], q.u[0] * q.v[1] - q.u[1] * q.v[0]];
    const rel: Vec3 = [C[0] - org[0], C[1] - org[1], C[2] - org[2]];
    return { q, n, rel, num: -vdot(n, rel), bias: q.bias ?? 0 };
  });
  const noise = o.noise ?? 0;
  const r = o.rng ?? Math.random;
  for (let py = 0; py < H; py++) {
    const yc = (py - K.cy) / K.fy; // pixel centres at integer coordinates
    for (let px = 0; px < W; px++) {
      const xc = (px - K.cx) / K.fx;
      const dx = Rwc[0]! * xc + Rwc[1]! * yc + Rwc[2]!;
      const dy = Rwc[3]! * xc + Rwc[4]! * yc + Rwc[5]!;
      const dz = Rwc[6]! * xc + Rwc[7]! * yc + Rwc[8]!;
      let best = Infinity;
      let g = scene.background;
      for (const e of qs) {
        const den = e.n[0] * dx + e.n[1] * dy + e.n[2] * dz;
        if (Math.abs(den) < 1e-12) continue;
        const lam = e.num / den - e.bias;
        if (!(lam > 1e-4) || lam >= best) continue;
        const hx = e.rel[0] + (lam + e.bias) * dx;
        const hy = e.rel[1] + (lam + e.bias) * dy;
        const hz = e.rel[2] + (lam + e.bias) * dz;
        const a = hx * e.q.u[0] + hy * e.q.u[1] + hz * e.q.u[2];
        if (a < 0 || a > e.q.su) continue;
        const b = hx * e.q.v[0] + hy * e.q.v[1] + hz * e.q.v[2];
        if (b < 0 || b > e.q.sv) continue;
        best = lam;
        g = e.q.tex(a, b);
      }
      if (noise) {
        const u1 = Math.max(r(), 1e-12);
        g += noise * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * r());
      }
      out[py * W + px] = g;
    }
  }
  return out;
}

/** Average of several renders over the exposure: motion blur. */
export function renderBlurred(K: Intrinsics, poses: readonly Rt[], scene: Scene, o: RenderOptions = {}): Uint8ClampedArray {
  const acc = new Float32Array(K.width * K.height);
  for (const T of poses) {
    const img = renderGray(K, T, scene, { ...o, noise: 0 });
    for (let i = 0; i < acc.length; i++) acc[i] = acc[i]! + img[i]!;
  }
  const out = new Uint8ClampedArray(acc.length);
  const r = o.rng ?? Math.random;
  for (let i = 0; i < acc.length; i++) {
    let g = acc[i]! / poses.length;
    if (o.noise) g += o.noise * Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
    out[i] = g;
  }
  return out;
}

/** Grey → RGBA (what a canvas gives the page). */
export function grayToRgba(g: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(g.length * 4);
  for (let i = 0; i < g.length; i++) {
    out[4 * i] = out[4 * i + 1] = out[4 * i + 2] = g[i]!;
    out[4 * i + 3] = 255;
  }
  return out;
}

/** World point seen through pixel (px, py) (first surface hit), or null. Used for ground-truth landmarks in tests. */
export function raycast(K: Intrinsics, camFromWorld: Rt, scene: Scene, px: number, py: number, t = 0): Vec3 | null {
  const Rwc = mT(camFromWorld.R);
  const C = vscale(mvec(Rwc, camFromWorld.t), -1);
  const d = mvec(Rwc, [(px - K.cx) / K.fx, (py - K.cy) / K.fy, 1]);
  let best = Infinity;
  for (const q of scene.quads) {
    const off = q.motion ? q.motion(t) : [0, 0, 0];
    const org: Vec3 = [q.origin[0] + off[0]!, q.origin[1] + off[1]!, q.origin[2] + off[2]!];
    const n: Vec3 = [q.u[1] * q.v[2] - q.u[2] * q.v[1], q.u[2] * q.v[0] - q.u[0] * q.v[2], q.u[0] * q.v[1] - q.u[1] * q.v[0]];
    const den = vdot(n, d);
    if (Math.abs(den) < 1e-12) continue;
    const rel: Vec3 = [C[0] - org[0], C[1] - org[1], C[2] - org[2]];
    const lam = -vdot(n, rel) / den;
    if (!(lam > 1e-4) || lam >= best) continue;
    const h: Vec3 = [rel[0] + lam * d[0], rel[1] + lam * d[1], rel[2] + lam * d[2]];
    const a = vdot(h, q.u);
    const b = vdot(h, q.v);
    if (a < 0 || a > q.su || b < 0 || b > q.sv) continue;
    best = lam;
  }
  return Number.isFinite(best) ? [C[0] + best * d[0], C[1] + best * d[1], C[2] + best * d[2]] : null;
}
