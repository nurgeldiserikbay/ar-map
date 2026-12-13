/**
 * Scan coverage and a "where to look next" hint for the first scan of a room.
 *
 * A saved map is found again only from views that resemble the ones it was
 * built from: roughly the same viewing direction and a similar distance to the
 * surfaces (BRIEF descriptors survive about 1.5× change of scale). So coverage
 * is counted over viewing directions (yaw sectors around the vertical) and, in
 * each, over distance to what the camera looked at (near / far).
 *
 * Input is what any session already has: keyframe poses (camFromMap, CV axes,
 * map RH Y-up) and map points. No images. Engine- and project-independent.
 */
import { cameraCenter, mT, mvec, rtApply, type Rt, type Vec3 } from './geometry.ts';

export interface ScanCoverageOptions {
  /** Number of yaw sectors (default 8, 45° each). */
  sectors: number;
  /** Views needed before a sector counts as covered (default 2). */
  minViews: number;
  /** Depth (m, median over points in view) from which a view counts as "far" (default 2.2). */
  farM: number;
  /** Depth below which a view counts as "near" (default 1.6). */
  nearM: number;
  /** Points in view needed for a view to count (default 10). */
  minPoints: number;
  /** Half field of view used to decide what a keyframe looked at, as tan (default 0.6 × 0.45). */
  tanX: number;
  tanY: number;
}

export const DEFAULT_SCAN_COVERAGE: ScanCoverageOptions = { sectors: 8, minViews: 2, farM: 2.2, nearM: 1.6, minPoints: 10, tanX: 0.6, tanY: 0.45 };

export interface SectorCoverage {
  /** Centre of the sector: yaw of the viewing direction, degrees; 0 = looking along map −Z, +90 = along +X. */
  yawDeg: number;
  views: number;
  near: boolean;
  far: boolean;
}

export interface ScanCoverage {
  sectors: SectorCoverage[];
  /** 0..1: half for enough views in a sector, quarter each for a near and a far view, averaged over sectors. */
  score: number;
}

export type ScanHintKind = 'turn-left' | 'turn-right' | 'step-back' | 'step-closer' | 'keep-looking' | 'done';

export interface ScanHint {
  kind: ScanHintKind;
  /** Signed turn to the target sector, degrees (+ = right). 0 when no turn is needed. */
  turnDeg: number;
  /** Target sector (index into ScanCoverage.sectors), or −1 when done. */
  sector: number;
}

/** Viewing direction of a camFromMap pose in the map frame (CV: camera looks along +Z). */
function viewDir(T: Rt): Vec3 {
  return mvec(mT(T.R), [0, 0, 1]);
}

/** Yaw of a direction in degrees: 0 = −Z, +90 = +X, in (−180, 180]. */
export function yawDeg(d: Vec3): number {
  return (Math.atan2(d[0], -d[2]) * 180) / Math.PI;
}

const wrap = (a: number) => {
  let x = ((a + 180) % 360 + 360) % 360 - 180;
  if (x === -180) x = 180;
  return x;
};

function sectorOf(yaw: number, n: number): number {
  const w = 360 / n;
  return ((Math.round(yaw / w) % n) + n) % n;
}

/** Median depth of map points in a keyframe's view, or null when too few are visible. */
function viewDepth(T: Rt, points: readonly Vec3[], o: ScanCoverageOptions): number | null {
  const z: number[] = [];
  for (const X of points) {
    const c = rtApply(T, X);
    if (c[2] < 0.2) continue;
    if (Math.abs(c[0] / c[2]) > o.tanX || Math.abs(c[1] / c[2]) > o.tanY) continue;
    z.push(c[2]);
  }
  if (z.length < o.minPoints) return null;
  z.sort((a, b) => a - b);
  return z[z.length >> 1]!;
}

export function scanCoverage(keyframes: readonly Rt[], points: readonly Vec3[], opts: Partial<ScanCoverageOptions> = {}): ScanCoverage {
  const o = { ...DEFAULT_SCAN_COVERAGE, ...opts };
  const n = o.sectors;
  const sectors: SectorCoverage[] = Array.from({ length: n }, (_, i) => ({ yawDeg: wrap((i * 360) / n), views: 0, near: false, far: false }));
  for (const T of keyframes) {
    const d = viewDir(T);
    // Looking at the floor or ceiling says little about the walls.
    if (Math.abs(d[1]) > 0.85) continue;
    const depth = viewDepth(T, points, o);
    if (depth === null) continue;
    const s = sectors[sectorOf(yawDeg(d), n)]!;
    s.views++;
    if (depth <= o.nearM) s.near = true;
    if (depth >= o.farM) s.far = true;
  }
  const score = sectors.reduce((a, s) => a + (s.views >= o.minViews ? 0.5 : 0) + (s.near ? 0.25 : 0) + (s.far ? 0.25 : 0), 0) / n;
  return { sectors, score };
}

/**
 * What to ask the user next, from the current pose: turn towards the nearest
 * sector that lacks views, or, when the current direction is short of a far
 * (near) view, step back (closer). `done` when every sector is covered.
 */
export function scanHint(cov: ScanCoverage, current: Rt, opts: Partial<ScanCoverageOptions> = {}): ScanHint {
  const o = { ...DEFAULT_SCAN_COVERAGE, ...opts };
  const n = cov.sectors.length;
  const yaw = yawDeg(viewDir(current));
  const here = sectorOf(yaw, n);
  const s = cov.sectors[here]!;
  if (s.views >= o.minViews && !s.far) return { kind: 'step-back', turnDeg: 0, sector: here };
  if (s.views >= o.minViews && !s.near) return { kind: 'step-closer', turnDeg: 0, sector: here };
  if (s.views < o.minViews) return { kind: 'keep-looking', turnDeg: 0, sector: here };
  let best = -1;
  let bestTurn = 0;
  for (let i = 0; i < n; i++) {
    const c = cov.sectors[i]!;
    if (c.views >= o.minViews && c.near && c.far) continue;
    const turn = wrap(c.yawDeg - yaw);
    if (best < 0 || Math.abs(turn) < Math.abs(bestTurn)) {
      best = i;
      bestTurn = turn;
    }
  }
  if (best < 0) return { kind: 'done', turnDeg: 0, sector: -1 };
  return { kind: bestTurn > 0 ? 'turn-right' : 'turn-left', turnDeg: bestTurn, sector: best };
}

/** Camera position of a keyframe, for overlays (where the user stood). */
export const keyframeCenter = (T: Rt): Vec3 => cameraCenter(T);
