/**
 * Place prints: find a saved place again from ONE saved camera view, while a
 * world tracker (ARCore/WebXR, or this platform's VIO) gives live camera poses
 * in metres with gravity up.
 *
 * A print is the corners and 256-bit descriptors of one camera image plus the
 * pose it was taken from in the map frame — no picture. While the user looks
 * around, live frames see the same spots; two live sightings of a spot from
 * different places fix where it is in the live world. Enough such spots, seen
 * from the print's camera, fix where that camera was in the live world, and so
 * where the map frame is: world = Ry(yaw)·map + t (gravity is shared, only the
 * turn about the vertical and the shift are unknown).
 *
 * Method harvested from the owner's Virtual World game (room/relocEngine.ts,
 * relocMath.ts, 2026-12-13) and made generic: it uses this platform's corners
 * and descriptors (src/features.ts, src/descriptor.ts) instead of the game's
 * own ORB, and its frames (map RH Y-up, camera CV: x right, y down, z ahead).
 *
 * Unlike map relocalisation (tracker.loadPriorMap) it needs no 3D map, only
 * one image's features (~10 KB), but it needs a metric world tracker on the
 * second visit and the user must move a little (parallax).
 */
import { DESC_WORDS, canDescribe, describe, matchDescriptors } from './descriptor.ts';
import { cornerMinScore, detectCorners } from './features.ts';
import { blur121, resize, type Gray } from './image.ts';
import { cameraCenter, mT, mvec, rtCompose, rtInverse, vcross, vdot, vnorm, vsub, vunit, type Rt, type Vec3 } from './geometry.ts';
import type { Intrinsics } from './camera.ts';

export interface PlacePrint {
  version: 'place-print-v0';
  /** Intrinsics of the image the corners are in. */
  K: Intrinsics;
  /** Camera pose in the map frame (CV camera, cam_from_map). */
  camFromMap: Rt;
  /** x, y per corner, pixels. */
  pts: Float32Array;
  /** DESC_WORDS words per corner (brief256). */
  desc: Uint32Array;
}

export interface PrintOptions {
  maxCorners?: number;
  /** Corner grid cell, px. */
  cell?: number;
  /** Pyramid levels and scale between them. Default 4 × 1.25 (up to ~2× distance change). */
  levels?: number;
  scaleStep?: number;
}

/**
 * Corners and descriptors over a scale pyramid (factor `scaleStep`, like
 * ORB's 1.2–1.25): a place seen from twice as far still matches. Pixel
 * coordinates are of the full image.
 */
function features(g: Gray, o: PrintOptions): { pts: Float32Array; desc: Uint32Array } {
  const levels = o.levels ?? 4;
  const step = o.scaleStep ?? 1.25;
  const pts: number[] = [];
  const desc: number[] = [];
  const tmp = new Uint32Array(DESC_WORDS);
  // As the tracker (TrackerConfig.cornerRefLuma): a dim room keeps its corners.
  const minScore = cornerMinScore(g, 90, 40);
  for (let l = 0; l < levels; l++) {
    const s = step ** l;
    const lg = l === 0 ? g : resize(g, s);
    if (lg.w < 64 || lg.h < 64) break;
    const max = Math.round((o.maxCorners ?? 600) / (l === 0 ? 1.6 : 1.6 * s * s) ) ;
    const corners = detectCorners(lg, { cell: o.cell ?? 12, minScore, max: Math.max(40, max), border: 18 });
    const b = blur121(lg, 2);
    for (const c of corners) {
      if (!canDescribe(b, c.x, c.y)) continue;
      describe(b, c.x, c.y, tmp);
      pts.push((c.x + 0.5) * s - 0.5, (c.y + 0.5) * s - 0.5);
      for (const w of tmp) desc.push(w);
    }
  }
  return { pts: new Float32Array(pts), desc: new Uint32Array(desc) };
}

/** A print of one camera image whose pose in the map frame is known (e.g. while the marker is seen). */
export function makePlacePrint(g: Gray, K: Intrinsics, camFromMap: Rt, o: PrintOptions = {}): PlacePrint {
  return { version: 'place-print-v0', K, camFromMap, ...features(g, o) };
}

export const placePrintBytes = (p: PlacePrint) => p.pts.byteLength + p.desc.byteLength + 4 * (6 + 12);

// ------------------------------------------------------------------ math

interface Ray {
  origin: Vec3;
  dir: Vec3;
}

const angleBetween = (a: Vec3, b: Vec3) => Math.atan2(vnorm(vcross(a, b)), vdot(a, b));

function solve3(m: number[], b: Vec3): Vec3 | null {
  const [a, bb, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number];
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + bb * B + c * C;
  const s = Math.max(...m.map(Math.abs), 1e-12);
  if (Math.abs(det) < 1e-9 * s ** 3) return null;
  const inv = [A, -(bb * i - c * h), bb * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - bb * g), a * e - bb * d];
  return [(inv[0]! * b[0] + inv[1]! * b[1] + inv[2]! * b[2]) / det, (inv[3]! * b[0] + inv[4]! * b[1] + inv[5]! * b[2]) / det, (inv[6]! * b[0] + inv[7]! * b[1] + inv[8]! * b[2]) / det];
}

/** Least-squares meeting point of lines (origin, unit dir), optionally weighted. */
function closestToLines(lines: Ray[], w?: number[]): Vec3 | null {
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const b: Vec3 = [0, 0, 0];
  lines.forEach((r, k) => {
    const wk = w ? w[k]! : 1;
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        const p = ((i === j ? 1 : 0) - r.dir[i]! * r.dir[j]!) * wk;
        m[i * 3 + j] = m[i * 3 + j]! + p;
        b[i] = b[i]! + p * r.origin[j]!;
      }
  });
  return solve3(m, b);
}

/** Where one spot is from its live rays; null when too parallel, behind a camera or inconsistent. */
export function triangulateRays(rays: Ray[], minParallax = 0.07, maxErr = 0.03, maxDist = 10): Vec3 | null {
  if (rays.length < 2) return null;
  let wide = 0;
  for (let i = 0; i < rays.length; i++) for (let j = i + 1; j < rays.length; j++) wide = Math.max(wide, angleBetween(rays[i]!.dir, rays[j]!.dir));
  if (wide < minParallax) return null;
  const x = closestToLines(rays);
  if (!x) return null;
  for (const r of rays) {
    const to = vsub(x, r.origin);
    const dist = vnorm(to);
    if (vdot(to, r.dir) <= 0 || dist > maxDist || dist < 0.2) return null;
    if (angleBetween(to, r.dir) > maxErr) return null;
  }
  return x;
}

function triangulateRobust(rays: Ray[], minParallax: number): Vec3 | null {
  const all = triangulateRays(rays, minParallax);
  if (all || rays.length < 3) return all;
  let best: { x: Vec3; n: number } | null = null;
  for (let i = 0; i < rays.length; i++)
    for (let j = i + 1; j < rays.length; j++) {
      const x = triangulateRays([rays[i]!, rays[j]!], minParallax);
      if (!x) continue;
      const agree = rays.filter((r) => triangulateRays([rays[i]!, rays[j]!, r], minParallax) !== null);
      if (!best || agree.length > best.n) best = { x: triangulateRays(agree, minParallax) ?? x, n: agree.length };
    }
  return best && best.n >= 3 ? best.x : null;
}

/** Ry(yaw)·v, about the map's +Y (up). */
export const turnY = (yaw: number, v: Vec3): Vec3 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
};

/** world = Ry(yaw)·map + t. */
export interface MapInWorld {
  yaw: number;
  t: Vec3;
}

export interface SpotMatch {
  /** Where the spot is in the live world. */
  world: Vec3;
  /** Direction from the print's camera to it, map frame (unit). */
  dir: Vec3;
}

/**
 * The map's place in the world from spots seen by one print camera (centre
 * `c` in the map frame). For a turn ψ the print camera's centre in the world,
 * p = Ry(ψ)·c + t, is the point closest to the lines through each spot along
 * Ry(ψ)·dir — a small linear problem. Turns on a grid, pairs of spots by
 * RANSAC, then refinement (same scheme as the game's solveRoot).
 */
export function solveMapInWorld(c: Vec3, matches: SpotMatch[], o: { inlierAngle?: number; seed?: number; pairs?: number } = {}): (MapInWorld & { inliers: number; errRad: number }) | null {
  const n = matches.length;
  if (n < 6) return null;
  const tol = o.inlierAngle ?? 0.03;
  let seed = o.seed ?? 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pairs: [number, number][] = [];
  const nPairs = Math.min(o.pairs ?? 40, (n * (n - 1)) / 2);
  while (pairs.length < nPairs) {
    const a = Math.floor(rand() * n);
    const b = Math.floor(rand() * n);
    if (a !== b) pairs.push([a, b]);
  }
  const camAt = (yaw: number, idx: number[], w?: number[]) => closestToLines(idx.map((i) => ({ origin: matches[i]!.world, dir: turnY(yaw, matches[i]!.dir) })), w);
  const errOf = (yaw: number, p: Vec3, s: SpotMatch) => {
    const to = vsub(s.world, p);
    const d = turnY(yaw, s.dir);
    return vdot(to, d) <= 0 ? Math.PI : angleBetween(to, d);
  };
  const score = (yaw: number, p: Vec3) => {
    let inl = 0;
    let sum = 0;
    let cost = 0;
    for (const s of matches) {
      const e = errOf(yaw, p, s);
      if (e < tol) {
        inl++;
        sum += e;
        cost += e * e;
      } else cost += tol * tol;
    }
    return { inl, err: inl ? sum / inl : Math.PI, cost };
  };
  type Sol = { yaw: number; p: Vec3; inl: number; err: number; cost: number };
  let best: Sol | null = null;
  const STEPS = 180;
  for (let k = 0; k < STEPS; k++) {
    const yaw = -Math.PI + (k * 2 * Math.PI) / STEPS;
    for (const [a, b] of pairs) {
      const p = camAt(yaw, [a, b]);
      if (!p) continue;
      const s = score(yaw, p);
      if (!best || s.cost < best.cost) best = { yaw, p, inl: s.inl, err: s.err, cost: s.cost };
    }
  }
  if (!best || best.inl < 6) return null;
  let cur: Sol = best;
  for (const span of [0.05, 0.01, 0.002]) {
    const base = cur;
    const inl = matches.map((s, i) => (errOf(base.yaw, base.p, s) < tol * 1.5 ? i : -1)).filter((i) => i >= 0);
    // Misses grow with distance: weight 1/d² so every spot counts by its angle.
    const w = inl.map((i) => 1 / Math.max(0.25, vnorm(vsub(matches[i]!.world, base.p)) ** 2));
    for (let yaw = base.yaw - span; yaw <= base.yaw + span + 1e-9; yaw += span / 10) {
      const p = camAt(yaw, inl, w);
      if (!p) continue;
      const s = score(yaw, p);
      if (s.cost < cur.cost) cur = { yaw, p, inl: s.inl, err: s.err, cost: s.cost };
    }
  }
  const yaw = Math.atan2(Math.sin(cur.yaw), Math.cos(cur.yaw));
  return { yaw, t: vsub(cur.p, turnY(yaw, c)), inliers: cur.inl, errRad: cur.err };
}

// ------------------------------------------------------------------ relocaliser

export interface PrintFix extends MapInWorld {
  print: number;
  inliers: number;
  spots: number;
  errRad: number;
}

export interface PrintRelocOptions {
  /** Spots needed for an answer. Default 10. */
  minSpots?: number;
  /** Least angle between live rays to one spot, radians. Default 0.07 (~4°). */
  minParallax?: number;
  /** Live rays kept per spot. Default 8. */
  maxRays?: number;
  liveCorners?: number;
}

interface PrintState {
  p: PlacePrint;
  centre: Vec3;
  /** Rays of each print corner in the map frame (unit). */
  dirs: Vec3[];
  rays: Map<number, Ray[]>;
  lastSolve: number;
}

/**
 * Feeds live frames (image + camera pose in the live world, metric, +Y up);
 * returns where the map is in that world once a print is found.
 */
export class PrintRelocalizer {
  private readonly prints: PrintState[];
  private frames = 0;
  private readonly o: Required<PrintRelocOptions>;

  constructor(prints: readonly PlacePrint[], o: PrintRelocOptions = {}) {
    this.o = { minSpots: o.minSpots ?? 10, minParallax: o.minParallax ?? 0.07, maxRays: o.maxRays ?? 8, liveCorners: o.liveCorners ?? 500 };
    this.prints = prints.map((p) => {
      const mapFromCam = rtInverse(p.camFromMap);
      const dirs: Vec3[] = [];
      for (let i = 0; i < p.pts.length / 2; i++) dirs.push(vunit(mvec(mapFromCam.R, [(p.pts[2 * i]! - p.K.cx) / p.K.fx, (p.pts[2 * i + 1]! - p.K.cy) / p.K.fy, 1])));
      return { p, centre: cameraCenter(p.camFromMap), dirs, rays: new Map(), lastSolve: -10 };
    });
  }

  addFrame(g: Gray, K: Intrinsics, camFromWorld: Rt): { spots: number; fix: PrintFix | null } {
    this.frames++;
    const live = features(g, { maxCorners: this.o.liveCorners });
    if (live.pts.length / 2 < 20) return { spots: 0, fix: null };
    const centre = cameraCenter(camFromWorld);
    const Rwc = mT(camFromWorld.R);
    let spots = 0;
    let bestI = -1;
    let bestN = 0;
    this.prints.forEach((s, si) => {
      for (const m of matchDescriptors(s.p.desc, live.desc)) {
        const list = s.rays.get(m.q) ?? [];
        const last = list[list.length - 1];
        if (last && vnorm(vsub(last.origin, centre)) < 0.03) continue; // no new view
        list.push({ origin: centre, dir: vunit(mvec(Rwc, [(live.pts[2 * m.t]! - K.cx) / K.fx, (live.pts[2 * m.t + 1]! - K.cy) / K.fy, 1])) });
        if (list.length > this.o.maxRays) list.shift();
        s.rays.set(m.q, list);
      }
      let n = 0;
      for (const r of s.rays.values()) if (r.length >= 2) n++;
      spots += n;
      if (n > bestN && this.frames - s.lastSolve >= 2) {
        bestN = n;
        bestI = si;
      }
    });
    if (bestI < 0 || bestN < this.o.minSpots) return { spots, fix: null };
    const s = this.prints[bestI]!;
    s.lastSolve = this.frames;
    const matches: SpotMatch[] = [];
    for (const [q, rays] of s.rays) {
      if (rays.length < 2) continue;
      const x = triangulateRobust(rays, this.o.minParallax);
      if (x) matches.push({ world: x, dir: s.dirs[q]! });
    }
    if (matches.length < this.o.minSpots) return { spots, fix: null };
    let seed = this.frames;
    while (matches.length > 300) matches.splice((seed = (seed * 48271) % 2147483647) % matches.length, 1);
    const sol = solveMapInWorld(s.centre, matches, { seed: this.frames });
    const ok = sol && sol.inliers >= this.o.minSpots && sol.inliers >= matches.length * 0.4;
    return { spots, fix: ok ? { yaw: sol.yaw, t: sol.t, inliers: sol.inliers, errRad: sol.errRad, spots: matches.length, print: bestI } : null };
  }
}

/** cam_from_map of a live frame once the map is placed in the world (cam_from_world ∘ world_from_map). */
export function camFromMapVia(fix: MapInWorld, camFromWorld: Rt): Rt {
  const c = Math.cos(fix.yaw);
  const s = Math.sin(fix.yaw);
  return rtCompose(camFromWorld, { R: [c, 0, s, 0, 1, 0, -s, 0, c], t: fix.t });
}
