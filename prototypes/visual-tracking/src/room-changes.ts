/**
 * What changed in the room between two visits: things that appeared, were
 * taken away or moved, from two room geometries in the same map frame (the
 * same printed marker, or a map relocalised into the same frame). Draft
 * format, synthetic only.
 *
 * Only cells seen in both visits are compared (free in one, obstacle in the
 * other); floor the tracker did not see in either visit says nothing.
 */
import { FREE, OBSTACLE, type FloorGrid, type RoomGeometry } from './room-geometry.ts';

export interface RoomChange {
  /** Floor footprint, map (x, z). */
  min: [number, number];
  max: [number, number];
  areaM2: number;
}

export interface RoomChanges {
  appeared: RoomChange[];
  removed: RoomChange[];
  /** A removed and an appeared footprint of about the same size: the same thing moved. */
  moved: { from: RoomChange; to: RoomChange; distanceM: number }[];
  /** Share of the later grid that could be compared (seen in both visits). */
  comparedShare: number;
}

export interface RoomChangeOptions {
  /** Smaller changes are noise, m². Default 0.06 (about 25 × 25 cm). */
  minAreaM2?: number;
  /** A change must be at least this many cells across in both directions. Default 2. */
  minCells?: number;
  /** Sizes within this ratio make a move. Default 0.5 (half to double). */
  moveSizeRatio?: number;
}

function cellAt(g: FloorGrid, x: number, z: number): number {
  const i = Math.floor((x - g.x0) / g.cellM);
  const j = Math.floor((z - g.z0) / g.cellM);
  return i >= 0 && j >= 0 && i < g.cols && j < g.rows ? g.cells[j * g.cols + i]! : 0;
}

/** Connected (8-neighbour) groups of marked cells. */
function groups(g: FloorGrid, mark: Uint8Array, o: Required<RoomChangeOptions>): RoomChange[] {
  const seen = new Uint8Array(mark.length);
  const out: RoomChange[] = [];
  for (let s = 0; s < mark.length; s++) {
    if (!mark[s] || seen[s]) continue;
    const stack = [s];
    seen[s] = 1;
    let n = 0;
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    while (stack.length) {
      const k = stack.pop()!;
      const i = k % g.cols;
      const j = (k - i) / g.cols;
      n++;
      i0 = Math.min(i0, i), i1 = Math.max(i1, i), j0 = Math.min(j0, j), j1 = Math.max(j1, j);
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= g.cols || nj >= g.rows) continue;
          const nk = nj * g.cols + ni;
          if (mark[nk] && !seen[nk]) (seen[nk] = 1), stack.push(nk);
        }
    }
    const area = n * g.cellM * g.cellM;
    if (area < o.minAreaM2 || i1 - i0 + 1 < o.minCells || j1 - j0 + 1 < o.minCells) continue;
    out.push({ min: [g.x0 + i0 * g.cellM, g.z0 + j0 * g.cellM], max: [g.x0 + (i1 + 1) * g.cellM, g.z0 + (j1 + 1) * g.cellM], areaM2: area });
  }
  return out;
}

export function roomChanges(before: RoomGeometry, after: RoomGeometry, opts: RoomChangeOptions = {}): RoomChanges | null {
  const a = before.grid;
  const b = after.grid;
  if (!a || !b) return null;
  const o: Required<RoomChangeOptions> = { minAreaM2: opts.minAreaM2 ?? 0.06, minCells: opts.minCells ?? 2, moveSizeRatio: opts.moveSizeRatio ?? 0.5 };
  const appeared = new Uint8Array(b.cells.length);
  const removed = new Uint8Array(b.cells.length);
  let compared = 0;
  for (let j = 0; j < b.rows; j++)
    for (let i = 0; i < b.cols; i++) {
      const k = j * b.cols + i;
      const now = b.cells[k];
      const was = cellAt(a, b.x0 + (i + 0.5) * b.cellM, b.z0 + (j + 0.5) * b.cellM);
      const known = (v: number | undefined) => v === FREE || v === OBSTACLE;
      if (!known(now) || !known(was)) continue;
      compared++;
      if (was === FREE && now === OBSTACLE) appeared[k] = 1;
      if (was === OBSTACLE && now === FREE) removed[k] = 1;
    }
  const ap = groups(b, appeared, o);
  const rm = groups(b, removed, o);
  // Pair moves greedily by distance between footprint centres.
  const c = (r: RoomChange) => [(r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2] as const;
  const cand: { f: number; t: number; d: number }[] = [];
  rm.forEach((f, fi) =>
    ap.forEach((t, ti) => {
      const ratio = Math.min(f.areaM2, t.areaM2) / Math.max(f.areaM2, t.areaM2);
      if (ratio >= o.moveSizeRatio) cand.push({ f: fi, t: ti, d: Math.hypot(c(f)[0] - c(t)[0], c(f)[1] - c(t)[1]) });
    }),
  );
  cand.sort((x, y) => x.d - y.d);
  const usedF = new Set<number>();
  const usedT = new Set<number>();
  const moved: RoomChanges['moved'] = [];
  for (const m of cand) {
    if (usedF.has(m.f) || usedT.has(m.t)) continue;
    usedF.add(m.f), usedT.add(m.t);
    moved.push({ from: rm[m.f]!, to: ap[m.t]!, distanceM: m.d });
  }
  return {
    appeared: ap.filter((_, i) => !usedT.has(i)),
    removed: rm.filter((_, i) => !usedF.has(i)),
    moved,
    comparedShare: compared / b.cells.length,
  };
}
