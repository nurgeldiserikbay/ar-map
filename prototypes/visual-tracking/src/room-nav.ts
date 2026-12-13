/**
 * Walking on the real floor: a navigation grid from the room geometry
 * (room-geometry-v0) and paths around real furniture and walls, for a pet or
 * a character that walks in the room. Draft format room-nav-v0 (not a
 * contract yet). Map frame, metres, the floor plane (x, z).
 *
 * A cell is walkable when the agent's disc around its centre touches no
 * obstacle, no outside cell and no wall. Floor the tracker has not seen is
 * walkable at a higher cost (the sparse map leaves gaps on plain floors),
 * unless `unknown: 'blocked'`.
 */
import { FREE, OBSTACLE, OUTSIDE, type RoomGeometry } from './room-geometry.ts';

export interface NavOptions {
  /** Agent radius, m. Default 0.15. */
  agentRadiusM?: number;
  /** Unseen floor: walkable at this cost per metre (default 3), or 'blocked'. */
  unknown?: number | 'blocked';
}

export interface NavGrid {
  version: 'room-nav-v0';
  cellM: number;
  x0: number;
  z0: number;
  cols: number;
  rows: number;
  agentRadiusM: number;
  /** Cost per metre of each cell; 0 = not walkable. */
  cost: Float32Array;
}

export const BLOCKED = 0;

export function buildNavGrid(g: RoomGeometry, o: NavOptions = {}): NavGrid | null {
  const grid = g.grid;
  if (!grid) return null;
  const r = o.agentRadiusM ?? 0.15;
  const unknownCost = o.unknown ?? 3;
  const { cols, rows, cellM } = grid;
  // Distance (m) from each cell centre to the nearest hard cell (obstacle or outside): two-pass chamfer.
  const INF = 1e9;
  const dist = new Float32Array(cols * rows).fill(INF);
  for (let k = 0; k < dist.length; k++) if (grid.cells[k] === OBSTACLE || grid.cells[k] === OUTSIDE) dist[k] = 0;
  const a = cellM;
  const b = cellM * Math.SQRT2;
  const relax = (k: number, j: number, i: number, w: number) => {
    if (i < 0 || j < 0 || i >= cols || j >= rows) return;
    const v = dist[j * cols + i]! + w;
    if (v < dist[k]!) dist[k] = v;
  };
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      relax(k, j, i - 1, a), relax(k, j - 1, i, a), relax(k, j - 1, i - 1, b), relax(k, j - 1, i + 1, b);
    }
  for (let j = rows - 1; j >= 0; j--)
    for (let i = cols - 1; i >= 0; i--) {
      const k = j * cols + i;
      relax(k, j, i + 1, a), relax(k, j + 1, i, a), relax(k, j + 1, i + 1, b), relax(k, j + 1, i - 1, b);
    }
  const cost = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      const x = grid.x0 + (i + 0.5) * cellM;
      const z = grid.z0 + (j + 0.5) * cellM;
      // A hard cell's edge is half a cell from its centre.
      if (dist[k]! - cellM * 0.5 < r) continue;
      if (g.walls.some((w) => w.normal[0] * x + w.normal[1] * z - w.d < r)) continue;
      const c = grid.cells[k];
      if (c === FREE) cost[k] = 1;
      else if (unknownCost !== 'blocked') cost[k] = unknownCost;
    }
  return { version: 'room-nav-v0', cellM, x0: grid.x0, z0: grid.z0, cols, rows, agentRadiusM: r, cost };
}

const cellOf = (n: NavGrid, x: number, z: number): [number, number] => [Math.floor((x - n.x0) / n.cellM), Math.floor((z - n.z0) / n.cellM)];
const centre = (n: NavGrid, i: number, j: number): [number, number] => [n.x0 + (i + 0.5) * n.cellM, n.z0 + (j + 0.5) * n.cellM];
const walkable = (n: NavGrid, i: number, j: number) => i >= 0 && j >= 0 && i < n.cols && j < n.rows && n.cost[j * n.cols + i]! > 0;

/** Can the agent stand at (x, z)? */
export function canStand(n: NavGrid, x: number, z: number): boolean {
  const [i, j] = cellOf(n, x, z);
  return walkable(n, i, j);
}

/** Nearest walkable cell within `maxM` of (x, z), or null. */
function snap(n: NavGrid, x: number, z: number, maxM: number): [number, number] | null {
  const [ci, cj] = cellOf(n, x, z);
  if (walkable(n, ci, cj)) return [ci, cj];
  const R = Math.ceil(maxM / n.cellM);
  let best: [number, number] | null = null;
  let bd = Infinity;
  for (let dj = -R; dj <= R; dj++)
    for (let di = -R; di <= R; di++) {
      if (!walkable(n, ci + di, cj + dj)) continue;
      const d = di * di + dj * dj;
      if (d < bd && Math.sqrt(d) * n.cellM <= maxM) (bd = d), (best = [ci + di, cj + dj]);
    }
  return best;
}

/** Straight segment between two points crosses only walkable cells (sampled at a quarter cell). */
export function lineWalkable(n: NavGrid, a: [number, number], b: [number, number]): boolean {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const steps = Math.max(1, Math.ceil(len / (n.cellM * 0.25)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const [i, j] = cellOf(n, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
    if (!walkable(n, i, j)) return false;
  }
  return true;
}

export interface NavPath {
  /** Waypoints, map (x, z), from the (snapped) start to the (snapped) goal. */
  points: [number, number][];
  lengthM: number;
  /** Share of the path's length over floor the tracker has not seen. */
  unknownShare: number;
}

/**
 * Shortest path (A*, 8-connected, no corner cutting, cost per metre per cell)
 * from `from` to `to`, then shortened by line of sight. Start and goal snap to
 * walkable floor within `snapM` (default 0.5 m). Null when there is no way.
 */
export function findPath(n: NavGrid, from: [number, number], to: [number, number], snapM = 0.5): NavPath | null {
  const s = snap(n, from[0], from[1], snapM);
  const t = snap(n, to[0], to[1], snapM);
  if (!s || !t) return null;
  const N = n.cols * n.rows;
  const g = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const minCost = 1;
  const h = (i: number, j: number) => {
    const dx = Math.abs(i - t[0]);
    const dz = Math.abs(j - t[1]);
    return (Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz)) * n.cellM * minCost;
  };
  // Binary heap of [f, k].
  const heap: [number, number][] = [];
  const push = (f: number, k: number) => {
    heap.push([f, k]);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p]![0] <= heap[c]![0]) break;
      [heap[p], heap[c]] = [heap[c]!, heap[p]!];
      c = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = 2 * c + 1;
        const r = l + 1;
        let m = c;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c]!, heap[m]!];
        c = m;
      }
    }
    return top;
  };
  const sk = s[1] * n.cols + s[0];
  const tk = t[1] * n.cols + t[0];
  g[sk] = 0;
  push(h(s[0], s[1]), sk);
  while (heap.length) {
    const [, k] = pop();
    if (closed[k]) continue;
    closed[k] = 1;
    if (k === tk) break;
    const i = k % n.cols;
    const j = (k - i) / n.cols;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = i + di;
        const nj = j + dj;
        if (!walkable(n, ni, nj)) continue;
        if (di && dj && (!walkable(n, i + di, j) || !walkable(n, i, j + dj))) continue;
        const nk = nj * n.cols + ni;
        const step = (di && dj ? Math.SQRT2 : 1) * n.cellM * 0.5 * (n.cost[k]! + n.cost[nk]!);
        const ng = g[k]! + step;
        if (ng < g[nk]!) {
          g[nk] = ng;
          prev[nk] = k;
          push(ng + h(ni, nj), nk);
        }
      }
  }
  if (!Number.isFinite(g[tk]!)) return null;
  const cells: number[] = [];
  for (let k = tk; k !== -1; k = prev[k]!) cells.push(k);
  cells.reverse();
  const raw = cells.map((k) => centre(n, k % n.cols, Math.floor(k / n.cols)));
  // Line-of-sight shortening only across seen floor of the same kind (do not trade cheap floor for unseen floor).
  const costAt = (p: [number, number]) => {
    const [i, j] = cellOf(n, p[0], p[1]);
    return n.cost[j * n.cols + i]!;
  };
  const sameCost = (a: [number, number], b: [number, number]) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / (n.cellM * 0.25)));
    const c0 = Math.max(costAt(a), costAt(b));
    for (let q = 0; q <= steps; q++) {
      const u = q / steps;
      if (costAt([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]) > c0) return false;
    }
    return true;
  };
  const pts: [number, number][] = [raw[0]!];
  let anchor = 0;
  while (anchor < raw.length - 1) {
    let far = anchor + 1;
    for (let q = raw.length - 1; q > anchor + 1; q--)
      if (lineWalkable(n, raw[anchor]!, raw[q]!) && sameCost(raw[anchor]!, raw[q]!)) {
        far = q;
        break;
      }
    pts.push(raw[far]!);
    anchor = far;
  }
  let len = 0;
  let unk = 0;
  for (let q = 1; q < pts.length; q++) {
    const a = pts[q - 1]!;
    const b = pts[q]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    len += d;
    if (costAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) > 1) unk += d;
  }
  return { points: pts, lengthM: len, unknownShare: len ? unk / len : 0 };
}
