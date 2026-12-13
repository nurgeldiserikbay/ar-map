/**
 * Room geometry from the tracker's sparse map (DOM-free, game-agnostic).
 *
 * Input: map points (landmark positions in the map frame: right-handed, Y up,
 * metres; with a marker on the floor the floor is near y = 0). Output: what a
 * game needs to place things and move characters:
 *  - floor height (and ceiling when seen),
 *  - walls: vertical planes with their extent,
 *  - obstacles: occupied cells of a floor grid and their boxes (furniture),
 *  - free floor: cells seen as floor, inside the walls, away from obstacles.
 * Sparse VO points are only where the picture has texture: plain walls and
 * floors give few points, so everything here is "what was seen", never a
 * claim about what was not. Confidence fields say how much supports each item.
 *
 * Steps: height histogram for horizontal planes (floor = lowest strong peak),
 * sequential RANSAC of vertical planes on the points between floor and
 * ceiling, the remaining points above the floor binned into a grid and joined
 * into obstacles. Deterministic (seeded RANSAC).
 */
import type { Vec3 } from './geometry.ts';

export interface MapPoint {
  X: Vec3;
  /** Frames the point was seen in; few = less reliable. */
  seen?: number;
}

export interface RoomGeometryOptions {
  /** Known floor height (marker on the floor: 0); refined from the points near it. Null = estimate. */
  floorY?: number | null;
  /** Points seen in fewer frames are ignored. Default 3. */
  minSeen?: number;
  /** Grid cell, m. Default 0.1. */
  cellM?: number;
  /** Plane inlier distance, m. Default 0.03. */
  planeTolM?: number;
  /** A wall needs this much horizontal extent and this many points. Defaults 0.6 m, 15. */
  wallMinSpanM?: number;
  wallMinPoints?: number;
  /** Inliers further apart than this along the line split it; only the longest run can be a wall. Default 0.6 m. */
  wallMaxGapM?: number;
  /** A wall must reach this high above the floor (furniture sides don't). Default 1.0 m. */
  wallMinTopM?: number;
  /** Points lower than this above the floor are floor texture or map noise (the sparse map floor is not flat to ±15 cm far from the marker), not obstacles. Default 0.2 m. */
  obstacleMinH?: number;
  /** Points higher than this above the floor are not obstacles for walking (lamps, shelves above head). Default 1.9 m. */
  obstacleMaxH?: number;
  /** Cells with fewer points are noise. Default 1 (the cluster size filters noise). */
  obstacleCellPoints?: number;
  /** Occupied cells this close join one obstacle (sparse points on furniture), m. Default 0.25. */
  obstacleLinkM?: number;
  /** Floor counts as seen this far from a floor point (sparse points), m. Default 0.3. */
  floorReachM?: number;
  /** Points this close to a wall belong to it (map noise, skirting, pictures), m. Default 0.12. */
  wallBandM?: number;
  /** Obstacles lower than this are dropped (a rug, map noise on the floor), m. Default 0.25. */
  obstacleMinTopM?: number;
  /** Obstacles with fewer points are dropped. Default 8. */
  obstacleMinPoints?: number;
  seed?: number;
}

export interface Wall {
  /** Unit horizontal normal (x, z), pointing into the room (towards the map origin). */
  normal: [number, number];
  /** Plane: normal · (x, z) = d. */
  d: number;
  /** Ends of the seen part of the wall on the floor, map (x, z). */
  from: [number, number];
  to: [number, number];
  /** Heights seen, m (map y). */
  yMin: number;
  yMax: number;
  points: number;
  /** RMS distance of its points to the plane, m. */
  rmsM: number;
}

export interface Obstacle {
  /** Axis-aligned box in the map frame. */
  min: Vec3;
  max: Vec3;
  points: number;
}

export interface FloorGrid {
  cellM: number;
  /** Map (x, z) of the corner of cell (0, 0). */
  x0: number;
  z0: number;
  cols: number;
  rows: number;
  /**
   * Per cell (row-major, row = z): 0 unknown, 1 free floor (floor seen,
   * inside the walls, no obstacle), 2 obstacle, 3 outside the walls.
   */
  cells: Uint8Array;
}

export interface RoomGeometry {
  version: 'room-geometry-v0';
  /** Map points used / given. */
  points: { used: number; total: number };
  floor: { y: number; points: number } | null;
  ceiling: { y: number; points: number } | null;
  walls: Wall[];
  obstacles: Obstacle[];
  grid: FloorGrid | null;
}

export const FREE = 1;
export const OBSTACLE = 2;
export const OUTSIDE = 3;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const quantile = (xs: number[], q: number): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]!;
};

/** Horizontal planes: peaks of the height histogram (2 cm bins, smoothed). */
function heightPeaks(ys: number[], minCount: number): { y: number; count: number }[] {
  if (!ys.length) return [];
  const bin = 0.02;
  const lo = Math.min(...ys);
  const n = Math.floor((Math.max(...ys) - lo) / bin) + 1;
  const h = new Float64Array(n);
  for (const y of ys) h[Math.floor((y - lo) / bin)]! += 1;
  const s = new Float64Array(n);
  for (let i = 0; i < n; i++) s[i] = (h[i - 1] ?? 0) + h[i]! + (h[i + 1] ?? 0);
  const peaks: { y: number; count: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (s[i]! < minCount) continue;
    if (s[i]! < (s[i - 1] ?? 0) || s[i]! < (s[i + 1] ?? 0)) continue;
    if (peaks.length && i - Math.round((peaks[peaks.length - 1]!.y - lo) / bin) < 3) continue;
    peaks.push({ y: lo + (i + 0.5) * bin, count: s[i]! });
  }
  return peaks;
}

/**
 * Local floor height: for each 0.5 m cell, the lowest height band (2 cm bins)
 * with at least 3 points among the points within 0.75 m that are no more than
 * 0.35 m above the global floor. Cells without such points use the global floor.
 */
function localFloorField(pts: Vec3[], fy: number, tol: number): (x: number, z: number) => number {
  const C = 0.5;
  const cand = pts.filter((p) => p[1] > fy - 0.2 && p[1] < fy + 0.35);
  const cache = new Map<string, number>();
  return (x, z) => {
    const i = Math.floor(x / C);
    const j = Math.floor(z / C);
    const key = `${i},${j}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const cx = (i + 0.5) * C;
    const cz = (j + 0.5) * C;
    const ys = cand.filter((p) => Math.hypot(p[0] - cx, p[2] - cz) < 0.75).map((p) => p[1]);
    let y = fy;
    if (ys.length >= 3) {
      const lo = fy - 0.2;
      const bins = new Uint16Array(28);
      for (const v of ys) bins[Math.min(27, Math.max(0, Math.floor((v - lo) / 0.02)))]! += 1;
      for (let b = 0; b < 28; b++) {
        const n = (bins[b - 1] ?? 0) + bins[b]! + (bins[b + 1] ?? 0);
        if (n >= 3) {
          const band = ys.filter((v) => Math.abs(v - (lo + (b + 0.5) * 0.02)) < Math.max(tol, 0.03));
          y = band.length ? quantile(band, 0.5) : lo + (b + 0.5) * 0.02;
          break;
        }
      }
    }
    cache.set(key, y);
    return y;
  };
}

/** Points within tol of a horizontal plane near y0: refined height (median) and count. */
function refinePlaneY(ys: number[], y0: number, tol: number): { y: number; points: number } | null {
  const near = ys.filter((y) => Math.abs(y - y0) < tol);
  return near.length ? { y: quantile(near, 0.5), points: near.length } : null;
}

export function buildRoomGeometry(input: readonly MapPoint[], o: RoomGeometryOptions = {}): RoomGeometry {
  const c = {
    floorY: o.floorY ?? null,
    minSeen: o.minSeen ?? 3,
    cellM: o.cellM ?? 0.1,
    planeTolM: o.planeTolM ?? 0.03,
    wallMinSpanM: o.wallMinSpanM ?? 0.6,
    wallMinPoints: o.wallMinPoints ?? 15,
    wallMaxGapM: o.wallMaxGapM ?? 0.8,
    wallMinTopM: o.wallMinTopM ?? 1.0,
    obstacleMinH: o.obstacleMinH ?? 0.2,
    obstacleMaxH: o.obstacleMaxH ?? 1.9,
    obstacleCellPoints: o.obstacleCellPoints ?? 1,
    obstacleLinkM: o.obstacleLinkM ?? 0.25,
    obstacleMinPoints: o.obstacleMinPoints ?? 8,
    floorReachM: o.floorReachM ?? 0.3,
    wallBandM: o.wallBandM ?? 0.12,
    obstacleMinTopM: o.obstacleMinTopM ?? 0.25,
    seed: o.seed ?? 1,
  };
  const pts = input.filter((p) => (p.seen ?? c.minSeen) >= c.minSeen && p.X.every(Number.isFinite)).map((p) => p.X);
  const out: RoomGeometry = { version: 'room-geometry-v0', points: { used: pts.length, total: input.length }, floor: null, ceiling: null, walls: [], obstacles: [], grid: null };
  if (pts.length < 10) return out;
  const ys = pts.map((p) => p[1]);

  // Floor and ceiling.
  const minPeak = Math.max(12, 0.04 * pts.length);
  const peaks = heightPeaks(ys, minPeak);
  const floorGuess = c.floorY ?? peaks[0]?.y ?? null;
  out.floor = floorGuess === null ? null : refinePlaneY(ys, floorGuess, c.floorY !== null ? 0.06 : c.planeTolM);
  if (out.floor && out.floor.points < 5) out.floor = null;
  const fy = out.floor?.y ?? quantile(ys, 0.02);
  const top = peaks.filter((p) => p.y > fy + 1.8).pop();
  out.ceiling = top ? refinePlaneY(ys, top.y, c.planeTolM) : null;
  const cy = out.ceiling?.y ?? Infinity;
  // The map's floor is not flat far from the marker (drift of a few cm per metre): the floor
  // height is found locally, as the lowest dense height band around each 0.5 m cell.
  const localFloor = localFloorField(pts, fy, c.planeTolM);
  const floorAt = (x: number, z: number) => localFloor(x, z);
  const isFloor = (p: Vec3) => Math.abs(p[1] - floorAt(p[0], p[2])) < c.planeTolM * 1.5;
  const isCeil = (p: Vec3) => Math.abs(p[1] - cy) < c.planeTolM * 1.5;

  // Walls: sequential RANSAC of vertical planes (lines in x, z) on points between floor and ceiling.
  const r = rng(c.seed);
  let rest = pts.filter((p) => !isFloor(p) && !isCeil(p));
  for (let w = 0; w < 12 && rest.length >= c.wallMinPoints; w++) {
    let best: { n: [number, number]; d: number; count: number } | null = null;
    const m = rest.length;
    const rx = new Float64Array(m);
    const rz = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      rx[i] = rest[i]![0];
      rz[i] = rest[i]![2];
    }
    const tol = c.planeTolM;
    for (let it = 0; it < 300; it++) {
      const ia = Math.floor(r() * m);
      const ib = Math.floor(r() * m);
      const dx = rx[ib]! - rx[ia]!;
      const dz = rz[ib]! - rz[ia]!;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const nx = -dz / len;
      const nz = dx / len;
      const d = nx * rx[ia]! + nz * rz[ia]!;
      let count = 0;
      for (let i = 0; i < m; i++) if (Math.abs(nx * rx[i]! + nz * rz[i]! - d) < tol) count++;
      if (!best || count > best.count) best = { n: [nx, nz], d, count };
    }
    const inlAll = best ? rest.filter((p) => Math.abs(best!.n[0] * p[0] + best!.n[1] * p[2] - best!.d) < c.planeTolM) : [];
    if (!best || inlAll.length < c.wallMinPoints) break;
    // Least-squares refit (2D line through the inliers' centroid, principal direction).
    const inl = inlAll;
    const mx = inl.reduce((s, p) => s + p[0], 0) / inl.length;
    const mz = inl.reduce((s, p) => s + p[2], 0) / inl.length;
    let sxx = 0;
    let sxz = 0;
    let szz = 0;
    for (const p of inl) {
      sxx += (p[0] - mx) ** 2;
      sxz += (p[0] - mx) * (p[2] - mz);
      szz += (p[2] - mz) ** 2;
    }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    const dir: [number, number] = [Math.cos(ang), Math.sin(ang)];
    let n: [number, number] = [-dir[1], dir[0]];
    let d = n[0] * mx + n[1] * mz;
    if (d > 0) {
      // Normal towards the origin (into the room): n · origin − d > 0.
      n = [-n[0], -n[1]];
      d = -d;
    }
    // A wall is continuous along its line. A line through scattered clutter (a
    // table edge, a sofa side and a corner lined up by chance) is not: keep the
    // longest run of inliers without a gap over wallMaxGapM, and judge only it.
    const order = inl.map((p) => ({ p, s: dir[0] * (p[0] - mx) + dir[1] * (p[2] - mz) })).sort((a, b) => a.s - b.s);
    let run = { from: 0, to: 0 };
    for (let i = 1, start = 0; i <= order.length; i++) {
      if (i === order.length || order[i]!.s - order[i - 1]!.s > c.wallMaxGapM) {
        if (i - start > run.to - run.from) run = { from: start, to: i };
        start = i;
      }
    }
    const seg = order.slice(run.from, run.to).map((o) => o.p);
    // Only the run leaves the search; other runs may be another stretch of the same wall (merged below) or another wall.
    const used = new Set(seg.length >= c.wallMinPoints ? seg : inl);
    rest = rest.filter((p) => !used.has(p));
    if (seg.length < c.wallMinPoints) continue;
    const along = order.slice(run.from, run.to).map((o) => o.s);
    const s0 = quantile(along, 0.02);
    const s1 = quantile(along, 0.98);
    const wy = seg.map((p) => p[1]);
    const yMax = quantile(wy, 0.98);
    if (s1 - s0 < c.wallMinSpanM || yMax - fy < c.wallMinTopM) continue; // furniture side, clutter
    const rms = Math.sqrt(seg.reduce((s, p) => s + (n[0] * p[0] + n[1] * p[2] - d) ** 2, 0) / seg.length);
    out.walls.push({
      normal: n,
      d,
      from: [mx + dir[0] * s0, mz + dir[1] * s0],
      to: [mx + dir[0] * s1, mz + dir[1] * s1],
      yMin: quantile(wy, 0.02),
      yMax,
      points: seg.length,
      rmsM: rms,
    });
  }
  // One wall seen twice (map noise splits it): merge planes within 10° and 15 cm.
  out.walls.sort((a, b) => b.points - a.points);
  for (let i = 0; i < out.walls.length; i++)
    for (let j = out.walls.length - 1; j > i; j--) {
      const a = out.walls[i]!;
      const b = out.walls[j]!;
      if (a.normal[0] * b.normal[0] + a.normal[1] * b.normal[1] < Math.cos((10 * Math.PI) / 180) || Math.abs(a.d - b.d) > 0.15) continue;
      const dir: [number, number] = [a.normal[1], -a.normal[0]];
      const along = (p: [number, number]) => dir[0] * p[0] + dir[1] * p[1];
      const ends = [a.from, a.to, b.from, b.to].sort((p, q) => along(p) - along(q));
      const proj = (p: [number, number]): [number, number] => {
        const off = a.normal[0] * p[0] + a.normal[1] * p[1] - a.d;
        return [p[0] - a.normal[0] * off, p[1] - a.normal[1] * off];
      };
      a.from = proj(ends[0]!);
      a.to = proj(ends[3]!);
      a.yMin = Math.min(a.yMin, b.yMin);
      a.yMax = Math.max(a.yMax, b.yMax);
      a.points += b.points;
      out.walls.splice(j, 1);
    }
  const behindWall = (x: number, z: number, margin: number) => out.walls.some((w) => w.normal[0] * x + w.normal[1] * z - w.d < -margin);
  const onWall = (p: Vec3) => out.walls.some((w) => w.normal[0] * p[0] + w.normal[1] * p[2] - w.d < c.wallBandM);

  // Grid over the seen area.
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[2]);
  const cell = c.cellM;
  const x0 = Math.floor(quantile(xs, 0.0) / cell) * cell;
  const z0 = Math.floor(quantile(zs, 0.0) / cell) * cell;
  const cols = Math.min(400, Math.ceil((Math.max(...xs) - x0) / cell) + 1);
  const rows = Math.min(400, Math.ceil((Math.max(...zs) - z0) / cell) + 1);
  const idx = (x: number, z: number) => {
    const i = Math.floor((x - x0) / cell);
    const j = Math.floor((z - z0) / cell);
    return i >= 0 && j >= 0 && i < cols && j < rows ? j * cols + i : -1;
  };
  const floorSeen = new Uint8Array(cols * rows);
  const occ = new Uint16Array(cols * rows);
  const occTop = new Float32Array(cols * rows).fill(-Infinity);
  const occPts: Vec3[][] = Array.from({ length: cols * rows }, () => []);
  for (const p of pts) {
    const k = idx(p[0], p[2]);
    if (k < 0) continue;
    const h = p[1] - floorAt(p[0], p[2]);
    if (isFloor(p)) floorSeen[k] = 1;
    else if (h > c.obstacleMinH && h < c.obstacleMaxH && !onWall(p) && !behindWall(p[0], p[2], c.planeTolM)) {
      occ[k]! += 1;
      occTop[k] = Math.max(occTop[k]!, p[1]);
      occPts[k]!.push(p);
    }
  }

  // Obstacles: occupied cells joined within obstacleLinkM.
  const isOcc = (k: number) => occ[k]! >= c.obstacleCellPoints;
  const link = Math.max(1, Math.round(c.obstacleLinkM / cell));
  const label = new Int32Array(cols * rows).fill(-1);
  for (let k = 0; k < cols * rows; k++) {
    if (!isOcc(k) || label[k]! >= 0) continue;
    const comp: number[] = [];
    const stack = [k];
    label[k] = k;
    while (stack.length) {
      const q = stack.pop()!;
      comp.push(q);
      const qi = q % cols;
      const qj = (q - qi) / cols;
      for (let dj = -link; dj <= link; dj++)
        for (let di = -link; di <= link; di++) {
          const i = qi + di;
          const j = qj + dj;
          if (i < 0 || j < 0 || i >= cols || j >= rows || di * di + dj * dj > link * link) continue;
          const nk = j * cols + i;
          if (label[nk]! < 0 && isOcc(nk)) {
            label[nk] = k;
            stack.push(nk);
          }
        }
    }
    const ps = comp.flatMap((q) => occPts[q]!);
    const heights = ps.map((p) => p[1] - floorAt(p[0], p[2]));
    if (ps.length < c.obstacleMinPoints || quantile(heights, 0.95) < c.obstacleMinTopM) {
      for (const q of comp) occ[q] = 0;
      continue;
    }
    const mx = Math.min(...ps.map((p) => p[0]));
    const Mx = Math.max(...ps.map((p) => p[0]));
    const mz = Math.min(...ps.map((p) => p[2]));
    const Mz = Math.max(...ps.map((p) => p[2]));
    const base = floorAt((mx + Mx) / 2, (mz + Mz) / 2);
    out.obstacles.push({
      min: [mx, base, mz],
      max: [Mx, base + quantile(heights, 0.95), Mz],
      points: ps.length,
    });
  }

  // Sparse floor points: a cell is seen floor when a floor point is within floorReachM.
  {
    const reach = Math.round(c.floorReachM / cell);
    const src = floorSeen.slice();
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        if (!src[j * cols + i]) continue;
        for (let dj = -reach; dj <= reach; dj++)
          for (let di = -reach; di <= reach; di++) {
            const a = i + di;
            const b = j + dj;
            if (a >= 0 && b >= 0 && a < cols && b < rows && di * di + dj * dj <= reach * reach) floorSeen[b * cols + a] = 1;
          }
      }
  }
  // Cells: obstacle, outside the walls, free floor (seen), unknown.
  const cells = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      const x = x0 + (i + 0.5) * cell;
      const z = z0 + (j + 0.5) * cell;
      if (isOcc(k)) cells[k] = OBSTACLE;
      else if (behindWall(x, z, 0)) cells[k] = OUTSIDE;
      else if (floorSeen[k]) cells[k] = FREE;
    }
  // Obstacle boxes cover their whole footprint, not only cells with points.
  for (const ob of out.obstacles)
    for (let z = ob.min[2]; z <= ob.max[2] + 1e-9; z += cell)
      for (let x = ob.min[0]; x <= ob.max[0] + 1e-9; x += cell) {
        const k = idx(x, z);
        if (k >= 0) cells[k] = OBSTACLE;
      }
  out.grid = { cellM: cell, x0, z0, cols, rows, cells };
  return out;
}

/**
 * Is a disc of `radiusM` around map (x, z) clear for putting something down?
 * 'free': all cells under it are seen free floor; 'blocked': it touches an
 * obstacle or a wall; 'unknown': part of it was never seen (plain floor, not
 * looked at yet). Games decide what to do with unknown.
 */
export function floorSpot(g: RoomGeometry, x: number, z: number, radiusM: number): 'free' | 'blocked' | 'unknown' {
  const grid = g.grid;
  if (!grid) return 'unknown';
  if (g.walls.some((w) => w.normal[0] * x + w.normal[1] * z - w.d < radiusM)) return 'blocked';
  const r = Math.ceil(radiusM / grid.cellM);
  const ci = Math.floor((x - grid.x0) / grid.cellM);
  const cj = Math.floor((z - grid.z0) / grid.cellM);
  let unknown = 0;
  let n = 0;
  for (let dj = -r; dj <= r; dj++)
    for (let di = -r; di <= r; di++) {
      const cx = grid.x0 + (ci + di + 0.5) * grid.cellM;
      const cz = grid.z0 + (cj + dj + 0.5) * grid.cellM;
      if (Math.hypot(cx - x, cz - z) > radiusM + grid.cellM * 0.5) continue;
      const i = ci + di;
      const j = cj + dj;
      n++;
      const v = i >= 0 && j >= 0 && i < grid.cols && j < grid.rows ? grid.cells[j * grid.cols + i]! : 0;
      if (v === OBSTACLE || v === OUTSIDE) return 'blocked';
      if (v !== FREE) unknown++;
    }
  // Sparse points: floor texture leaves gaps, so a mostly seen disc counts as free.
  return n && unknown / n <= 0.5 ? 'free' : 'unknown';
}
