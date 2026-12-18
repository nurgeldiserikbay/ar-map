/**
 * Automatic arrangement of virtual items (furniture, decor, a pet bed) in a
 * real room: given room geometry (room-geometry-v0) and a list of items the
 * player has, find a pose for each so that
 *  - it stands on seen floor, inside the walls (as segments: the seen part
 *    plus 0.3 m, so L-shaped rooms keep both wings), off real furniture,
 *  - items do not overlap each other or the free space kept in front of them,
 *  - a walkway stays: the floor a person (walkwayM wide) can walk on is not
 *    split into new parts, and given points (a door, the player) stay
 *    connected,
 *  - it sits sensibly: 'wall' items with the back to a wall, 'corner' items
 *    in a corner, 'center' items in the middle of the free floor, 'floor'
 *    items out of the way near the walls.
 * Draft format room-arrange-v0 (not a contract). Deterministic, engine-free.
 *
 * Style is optional and separate: an AI model (any LLM, called by the game,
 * the SDK holds no keys) may get `arrangePrompt(...)` and answer with hints
 * (which wall, next to what, facing what, what to skip); `parseArrangeHints`
 * checks the answer. Hints only steer the choice: every pose still passes the
 * same geometric checks, so a wrong answer cannot put a sofa through a wall.
 *
 * Poses: map frame (RH, +Y up) or, with handedness 'lh', z flipped for
 * left-handed engines. In the output frame the item's front is its local +z
 * (as engine models face +Z): yaw maps local +x to (cos, 0, −sin) and the
 * front to (sin, 0, cos). Position = centre of the footprint on the floor.
 */
import { FREE, OBSTACLE, OUTSIDE, type RoomGeometry } from './room-geometry.ts';
import type { Vec3 } from './geometry.ts';

export type ArrangeKind = 'wall' | 'corner' | 'center' | 'floor';

export interface ArrangeItem {
  id: string;
  /** Width (side to side, item x), height, depth (back to front, item z), m. */
  size: [number, number, number];
  /** Default 'floor'. */
  kind?: ArrangeKind;
  /** Free floor kept in front of it (wardrobe doors, a seat), m. Default 0. */
  frontClearM?: number;
  /** Higher goes first. Default 0; ties: larger footprint first, then input order. */
  priority?: number;
  /** Free words for the AI step (e.g. 'sofa', 'plant'); not used by the geometry. */
  tags?: string[];
}

/** Style hints (from an AI model or the game). Unknown ids are ignored. */
export interface ArrangeHint {
  id: string;
  /** Replaces the item's kind. */
  kind?: ArrangeKind;
  /** Preferred wall (index in geometry.walls) for 'wall' and 'corner' items. */
  wall?: number;
  /** Put it close to this item (placed first). */
  near?: string;
  /** Turn its front to this item ('center' and 'floor' items). */
  face?: string;
  /** Do not place it. */
  skip?: boolean;
  /** Lower goes first; before priority. */
  order?: number;
}

export interface ArrangeOptions {
  /** Width of the walkway a person needs, m. Default 0.6. */
  walkwayM?: number;
  /** Gap between an item's back and the wall, m. Default 0.02. */
  wallGapM?: number;
  /** Minimum gap between items (and to real furniture), m. Default 0.05. */
  spacingM?: number;
  /** Floor the tracker has not seen: 'avoid' (default: allowed, at most half the footprint, penalised), 'allow', 'blocked'. */
  unknown?: 'avoid' | 'allow' | 'blocked';
  /** Points on the floor, map (x, z), that must stay reachable from each other (a door, where the player stands). */
  keepReachable?: [number, number][];
  /** Walkable parts smaller than this do not count as a split walkway, m². Default 0.3. */
  minWalkAreaM2?: number;
  /** Step of candidate positions, m. Default 0.1. */
  stepM?: number;
  /** Walkway checks per item before giving up. Default 150. */
  maxWalkChecks?: number;
  /** Poses (best-scoring that pass every check) compared by walkable floor left. Default 8. */
  pickBest?: number;
  hints?: ArrangeHint[];
  /** 'rh' (default): map frame. 'lh': z flipped for left-handed engines (Unity, Babylon default). */
  handedness?: 'rh' | 'lh';
}

export interface ArrangePlacement {
  id: string;
  kind: ArrangeKind;
  /** Centre of the footprint on the floor (y = floor). */
  position: Vec3;
  /** Rotation about +Y, radians, in the output frame. */
  yawRad: number;
  rotation: [number, number, number, number];
  /** Footprint corners on the floor (x, z), output frame. */
  footprint: [number, number][];
  /** Wall its back is against (index in geometry.walls), or null. */
  wall: number | null;
  /** Share of the footprint on floor not seen yet. */
  unknownShare: number;
}

export type ArrangeSkipReason = 'no-floor' | 'no-space' | 'walkway' | 'skipped';

export interface ArrangeResult {
  version: 'room-arrange-v0';
  placed: ArrangePlacement[];
  skipped: { id: string; reason: ArrangeSkipReason }[];
  /** Walkable floor for a person (walkwayM wide), m², before and after. */
  walkableM2: { before: number; after: number };
}

/** Oriented rectangle on the floor: centre, yaw (map frame), half width (local x), half depth (local z). */
interface Rect {
  x: number;
  z: number;
  yaw: number;
  hx: number;
  hz: number;
}

interface Candidate {
  rect: Rect;
  wall: number | null;
  score: number;
  idx: number;
  cells: number[];
  unknown: number;
}

const axes = (r: Rect): [number, number, number, number] => {
  const c = Math.cos(r.yaw);
  const s = Math.sin(r.yaw);
  return [c, -s, s, c]; // local x = (c, −s), local z = (s, c)
};

/** Do two rectangles come closer than `gap`? (separating axis test) */
function rectsHit(a: Rect, b: Rect, gap: number): boolean {
  const A = axes(a);
  const B = axes(b);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const list = [A[0], A[1], A[2], A[3], B[0], B[1], B[2], B[3]];
  for (let k = 0; k < 8; k += 2) {
    const ax = list[k]!;
    const az = list[k + 1]!;
    const ra = (a.hx + gap / 2) * Math.abs(A[0] * ax + A[1] * az) + (a.hz + gap / 2) * Math.abs(A[2] * ax + A[3] * az);
    const rb = (b.hx + gap / 2) * Math.abs(B[0] * ax + B[1] * az) + (b.hz + gap / 2) * Math.abs(B[2] * ax + B[3] * az);
    if (Math.abs(dx * ax + dz * az) >= ra + rb) return false;
  }
  return true;
}

function corners(r: Rect): [number, number][] {
  const [ux, uz, vx, vz] = axes(r);
  const out: [number, number][] = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) out.push([r.x + sx * r.hx * ux + sz * r.hz * vx, r.z + sx * r.hx * uz + sz * r.hz * vz]);
  return out;
}

/** The free-space rectangle in front of an item. */
function frontRect(r: Rect, clear: number): Rect {
  const [, , vx, vz] = axes(r);
  return { x: r.x + vx * (r.hz + clear / 2), z: r.z + vz * (r.hz + clear / 2), yaw: r.yaw, hx: r.hx, hz: clear / 2 };
}

/** Grid cells whose centres lie inside the rectangle, plus the cell of its centre. */
function cellsIn(g: RoomGeometry, r: Rect): number[] {
  const grid = g.grid!;
  const { cellM, x0, z0, cols, rows } = grid;
  const [ux, uz, vx, vz] = axes(r);
  const ext = Math.abs(ux) * r.hx + Math.abs(vx) * r.hz;
  const ezt = Math.abs(uz) * r.hx + Math.abs(vz) * r.hz;
  const i0 = Math.max(0, Math.floor((r.x - ext - x0) / cellM));
  const i1 = Math.min(cols - 1, Math.floor((r.x + ext - x0) / cellM));
  const j0 = Math.max(0, Math.floor((r.z - ezt - z0) / cellM));
  const j1 = Math.min(rows - 1, Math.floor((r.z + ezt - z0) / cellM));
  const out: number[] = [];
  const ci = Math.floor((r.x - x0) / cellM);
  const cj = Math.floor((r.z - z0) / cellM);
  let centreIn = false;
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const dx = x0 + (i + 0.5) * cellM - r.x;
      const dz = z0 + (j + 0.5) * cellM - r.z;
      if (Math.abs(dx * ux + dz * uz) <= r.hx && Math.abs(dx * vx + dz * vz) <= r.hz) {
        out.push(j * cols + i);
        if (i === ci && j === cj) centreIn = true;
      }
    }
  if (!centreIn) out.push(ci >= 0 && cj >= 0 && ci < cols && cj < rows ? cj * cols + ci : -1);
  return out;
}

/** Walls count this far past their seen ends, m (corners close; as room-colliders wallExtendM, plus slack). */
const WALL_END_M = 0.3;

/**
 * Signed distance from a wall to (x, z) (positive inside the room), or +Infinity when (x, z) is not beside the
 * seen part of the wall: walls are segments, not endless planes, so the wing of an L-shaped room behind the
 * line of another wall stays usable.
 */
function wallDistance(w: RoomGeometry['walls'][number], x: number, z: number): number {
  const ex = w.to[0] - w.from[0];
  const ez = w.to[1] - w.from[1];
  const len = Math.sqrt(ex * ex + ez * ez);
  if (len < 1e-9) return Infinity;
  const t = ((x - w.from[0]) * ex + (z - w.from[1]) * ez) / len;
  if (t < -WALL_END_M || t > len + WALL_END_M) return Infinity;
  return w.normal[0] * x + w.normal[1] * z - w.d;
}

const insideWalls = (g: RoomGeometry, r: Rect): boolean => corners(r).every(([x, z]) => g.walls.every((w) => wallDistance(w, x, z) >= 0));

/** Walkable cells for a person and their connected parts (4-neighbour). */
function walkMap(g: RoomGeometry, rects: Rect[], radius: number, unknownBlocked: boolean): { label: Int32Array; sizes: number[] } {
  const grid = g.grid!;
  const { cols, rows, cellM, x0, z0, cells } = grid;
  const N = cols * rows;
  const INF = 1e9;
  const dist = new Float64Array(N).fill(INF);
  for (let k = 0; k < N; k++) if (cells[k] === OBSTACLE || cells[k] === OUTSIDE || (unknownBlocked && cells[k] !== FREE)) dist[k] = 0;
  for (const r of rects) for (const k of cellsIn(g, r)) if (k >= 0) dist[k] = 0;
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
  const label = new Int32Array(N).fill(-1);
  const ok = new Uint8Array(N);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (dist[k]! - cellM * 0.5 < radius) continue;
      const x = x0 + (i + 0.5) * cellM;
      const z = z0 + (j + 0.5) * cellM;
      if (g.walls.some((w) => wallDistance(w, x, z) < radius)) continue;
      ok[k] = 1;
    }
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let k = 0; k < N; k++) {
    if (!ok[k] || label[k]! >= 0) continue;
    const id = sizes.length;
    let n = 0;
    label[k] = id;
    stack.push(k);
    while (stack.length) {
      const q = stack.pop()!;
      n++;
      const i = q % cols;
      const j = (q - i) / cols;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const nk = nj * cols + ni;
        if (ok[nk] && label[nk]! < 0) (label[nk] = id), stack.push(nk);
      }
    }
    sizes.push(n);
  }
  return { label, sizes };
}

interface WalkState {
  big: number;
  area: number;
  /** All keep points snap to walkable floor in one part. */
  keepOk: boolean;
}

function walkState(g: RoomGeometry, m: { label: Int32Array; sizes: number[] }, minCells: number, keep: [number, number][]): WalkState {
  const grid = g.grid!;
  const big = m.sizes.filter((s) => s >= minCells).length;
  const area = m.sizes.reduce((s, n) => s + n, 0) * grid.cellM * grid.cellM;
  let keepOk = true;
  let first = -2;
  for (const [x, z] of keep) {
    // Nearest walkable cell within 0.5 m.
    const ci = Math.floor((x - grid.x0) / grid.cellM);
    const cj = Math.floor((z - grid.z0) / grid.cellM);
    const R = Math.ceil(0.5 / grid.cellM);
    let best = -1;
    let bd = Infinity;
    for (let dj = -R; dj <= R; dj++)
      for (let di = -R; di <= R; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= grid.cols || j >= grid.rows) continue;
        const l = m.label[j * grid.cols + i]!;
        const d = di * di + dj * dj;
        if (l >= 0 && d < bd && Math.sqrt(d) * grid.cellM <= 0.5) (bd = d), (best = l);
      }
    if (best < 0 || (first !== -2 && best !== first)) keepOk = false;
    first = best;
  }
  return { big, area, keepOk };
}

const q6 = (x: number) => Math.round(x * 1e6);
const wrapPi = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x <= -Math.PI) x += 2 * Math.PI;
  return x + 0;
};
/** sqrt(a² + b²) (not Math.hypot: engine ports get the same bits). */
const hyp = (a: number, b: number) => Math.sqrt(a * a + b * b);

/**
 * Place the items. Greedy, in order (hint order, priority, larger footprint,
 * input order): for each item the best-scoring pose that passes the checks.
 * Items that did not fit get a second chance: each is tried first once, and
 * the order that places more items is kept.
 */
export function arrangeRoom(g: RoomGeometry, items: readonly ArrangeItem[], o: ArrangeOptions = {}): ArrangeResult {
  const walkway = o.walkwayM ?? 0.6;
  const wallGap = o.wallGapM ?? 0.02;
  const spacing = o.spacingM ?? 0.05;
  const unknown = o.unknown ?? 'avoid';
  const step = o.stepM ?? 0.1;
  const maxChecks = o.maxWalkChecks ?? 150;
  const pick = Math.max(1, o.pickBest ?? 8);
  const keep = o.keepReachable ?? [];
  const zs = o.handedness === 'lh' ? -1 : 1;
  const floorY = g.floor?.y ?? 0;
  const hints = new Map<string, ArrangeHint>();
  for (const h of o.hints ?? []) if (!hints.has(h.id)) hints.set(h.id, h);

  const grid = g.grid;
  if (!grid) {
    return { version: 'room-arrange-v0', placed: [], skipped: items.map((it) => ({ id: it.id, reason: 'no-floor' as const })), walkableM2: { before: 0, after: 0 } };
  }
  const minCells = Math.max(1, Math.round((o.minWalkAreaM2 ?? 0.3) / (grid.cellM * grid.cellM)));
  const radius = walkway / 2;
  const unknownBlocked = unknown === 'blocked';

  // Order.
  const order = items.map((it, i) => ({ it, i, h: hints.get(it.id) }));
  order.sort((a, b) => {
    const oa = a.h?.order ?? Infinity;
    const ob = b.h?.order ?? Infinity;
    if (oa !== ob) return oa < ob ? -1 : 1;
    const pa = a.it.priority ?? 0;
    const pb = b.it.priority ?? 0;
    if (pa !== pb) return pb - pa;
    const fa = q6(a.it.size[0] * a.it.size[2]);
    const fb = q6(b.it.size[0] * b.it.size[2]);
    if (fa !== fb) return fb - fa;
    return a.i - b.i;
  });
  // An item placed near (or facing) another goes after it (a few passes; cycles stay as they are).
  for (let pass = 0; pass < order.length; pass++) {
    let moved = false;
    for (let k = 0; k < order.length; k++) {
      const h = order[k]!.h;
      const target = h?.near ?? h?.face;
      if (target === undefined) continue;
      const t = order.findIndex((e) => e.it.id === target);
      if (t > k) {
        const [e] = order.splice(k, 1);
        order.splice(t, 0, e!);
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }

  // Room centre: mean of the free cells.
  let sx = 0;
  let sz = 0;
  let nFree = 0;
  for (let j = 0; j < grid.rows; j++)
    for (let i = 0; i < grid.cols; i++)
      if (grid.cells[j * grid.cols + i] === FREE) (sx += grid.x0 + (i + 0.5) * grid.cellM), (sz += grid.z0 + (j + 0.5) * grid.cellM), nFree++;
  const cx = nFree ? sx / nFree : grid.x0 + (grid.cols * grid.cellM) / 2;
  const cz = nFree ? sz / nFree : grid.z0 + (grid.rows * grid.cellM) / 2;
  // Main direction of the room: yaw of the longest wall's normal (items in the middle line up with it).
  let mainYaw = 0;
  let longest = 0;
  for (const w of g.walls) {
    const len = hyp(w.to[0] - w.from[0], w.to[1] - w.from[1]);
    if (len > longest) (longest = len), (mainYaw = Math.atan2(w.normal[0], w.normal[1]));
  }

  const obstacleRects: Rect[] = g.obstacles.map((b) => ({ x: (b.min[0] + b.max[0]) / 2, z: (b.min[2] + b.max[2]) / 2, yaw: 0, hx: (b.max[0] - b.min[0]) / 2, hz: (b.max[2] - b.min[2]) / 2 }));
  const empty = walkState(g, walkMap(g, [], radius, unknownBlocked), minCells, keep);
  type Entry = (typeof order)[number];

  /** One greedy pass in the given order. */
  const run = (seq: Entry[]): ArrangeResult => {
    const placedRects: Rect[] = [];
    const clearRects: Rect[] = [];
    const byId = new Map<string, Rect>();
    const placed: ArrangePlacement[] = [];
    const skipped: ArrangeResult['skipped'] = [];

    let state = empty;

    for (const { it, h } of seq) {
      if (h?.skip) {
        skipped.push({ id: it.id, reason: 'skipped' });
        continue;
      }
      const kind: ArrangeKind = h?.kind ?? it.kind ?? 'floor';
      const hx = it.size[0] / 2;
      const hz = it.size[2] / 2;
      const clear = Math.max(0, it.frontClearM ?? 0);
      const near = h?.near !== undefined ? byId.get(h.near) : undefined;
      const face = h?.face !== undefined ? byId.get(h.face) : undefined;
      const cands: Candidate[] = [];
      const add = (rect: Rect, wall: number | null, score: number) => {
        let s = score;
        if (near) s -= 2 * hyp(rect.x - near.x, rect.z - near.z);
        if (h?.wall !== undefined && wall === h.wall) s += 5;
        const cl = cellsIn(g, rect);
        let unk = 0;
        for (const k of cl) if (k < 0 || grid.cells[k] !== FREE) unk++;
        const share = unk / cl.length;
        if (unknown === 'avoid') s -= 2 * share;
        cands.push({ rect, wall, score: s, idx: cands.length, cells: cl, unknown: share });
      };

      if (kind === 'wall' || kind === 'corner') {
        for (let wi = 0; wi < g.walls.length; wi++) {
          const w = g.walls[wi]!;
          const dx = w.to[0] - w.from[0];
          const dz = w.to[1] - w.from[1];
          const len = hyp(dx, dz);
          if (len < 2 * hx) continue;
          const tx = dx / len;
          const tz = dz / len;
          // The seen start, moved onto the plane.
          const off = w.normal[0] * w.from[0] + w.normal[1] * w.from[1] - w.d;
          const fx = w.from[0] - off * w.normal[0];
          const fz = w.from[1] - off * w.normal[1];
          const yaw = Math.atan2(w.normal[0], w.normal[1]);
          const n = Math.floor((len - 2 * hx) / step + 1e-9);
          for (let k = 0; k <= n; k++) {
            const s = hx + (n ? (k * (len - 2 * hx)) / n : (len - 2 * hx) / 2);
            const x = fx + tx * s + w.normal[0] * (hz + wallGap);
            const z = fz + tz * s + w.normal[1] * (hz + wallGap);
            // Wall items: the middle of the wall; corner items (fallback when no corner fits): the ends.
            const score = kind === 'wall' ? -0.5 * Math.abs(s - len / 2) : -3 - Math.min(s - hx, len - hx - s);
            add({ x, z, yaw, hx, hz }, wi, score);
          }
        }
        if (kind === 'corner') {
          for (let a = 0; a < g.walls.length; a++)
            for (let b = 0; b < g.walls.length; b++) {
              if (a === b) continue;
              const A = g.walls[a]!;
              const B = g.walls[b]!;
              const det = A.normal[0] * B.normal[1] - A.normal[1] * B.normal[0];
              if (Math.abs(det) < 0.7) continue; // not roughly perpendicular
              const px = (A.d * B.normal[1] - B.d * A.normal[1]) / det;
              const pz = (A.normal[0] * B.d - B.normal[0] * A.d) / det;
              // The corner must be near what was seen of both walls.
              const segDist = (w: typeof A) => {
                const ex = w.to[0] - w.from[0];
                const ez = w.to[1] - w.from[1];
                const l2 = ex * ex + ez * ez;
                const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - w.from[0]) * ex + (pz - w.from[1]) * ez) / l2)) : 0;
                return hyp(px - (w.from[0] + t * ex), pz - (w.from[1] + t * ez));
              };
              if (segDist(A) > 1 || segDist(B) > 1) continue;
              // Back to wall A, side to wall B.
              const x = px + A.normal[0] * (hz + wallGap) + B.normal[0] * (hx + wallGap);
              const z = pz + A.normal[1] * (hz + wallGap) + B.normal[1] * (hx + wallGap);
              add({ x, z, yaw: Math.atan2(A.normal[0], A.normal[1]), hx, hz }, a, 0);
            }
        }
      } else {
        const x0 = grid.x0;
        const z0 = grid.z0;
        const nx = Math.floor((grid.cols * grid.cellM) / step);
        const nz = Math.floor((grid.rows * grid.cellM) / step);
        for (let j = 0; j < nz; j++)
          for (let i = 0; i < nx; i++) {
            const x = x0 + (i + 0.5) * step;
            const z = z0 + (j + 0.5) * step;
            const c = grid.cells[Math.floor((z - z0) / grid.cellM) * grid.cols + Math.floor((x - x0) / grid.cellM)];
            if (c === OBSTACLE || c === OUTSIDE || (c !== FREE && unknown !== 'allow')) continue;
            let wallDist = Infinity;
            for (const w of g.walls) wallDist = Math.min(wallDist, wallDistance(w, x, z));
            const score = kind === 'center' ? -hyp(x - cx, z - cz) : Number.isFinite(wallDist) ? -Math.max(0, wallDist - Math.max(hx, hz) - 0.3) : 0;
            if (face) {
              add({ x, z, yaw: Math.atan2(face.x - x, face.z - z), hx, hz }, null, score);
            } else {
              add({ x, z, yaw: mainYaw, hx, hz }, null, score);
              add({ x, z, yaw: mainYaw + Math.PI / 2, hx, hz }, null, score - 0.01);
            }
          }
      }

      cands.sort((a, b) => {
        const d = q6(b.score) - q6(a.score);
        return d !== 0 ? d : a.idx - b.idx;
      });

      // The first `pick` poses that pass every check compete: score plus walkable floor left (m²),
      // so a bed does not take the middle of a wall when that cuts the room in two narrow halves.
      let checks = 0;
      let reason: ArrangeSkipReason = 'no-space';
      let best: { c: Candidate; front: Rect | null; after: WalkState; value: number } | null = null;
      let passed = 0;
      for (const c of cands) {
        const r = c.rect;
        if (!insideWalls(g, r)) continue;
        // Floor under it.
        if (c.cells.some((k) => k >= 0 && (grid.cells[k] === OBSTACLE || grid.cells[k] === OUTSIDE))) continue;
        if (c.unknown > 0 && (unknown === 'blocked' || (unknown === 'avoid' && c.unknown > 0.5))) continue;
        if (obstacleRects.some((b) => rectsHit(r, b, spacing))) continue;
        if (placedRects.some((p) => rectsHit(r, p, spacing))) continue;
        if (clearRects.some((p) => rectsHit(r, p, 0))) continue;
        let front: Rect | null = null;
        if (clear > 0) {
          front = frontRect(r, clear);
          if (!insideWalls(g, front)) continue;
          if (cellsIn(g, front).some((k) => k >= 0 && (grid.cells[k] === OBSTACLE || grid.cells[k] === OUTSIDE))) continue;
          if (obstacleRects.some((b) => rectsHit(front!, b, 0)) || placedRects.some((p) => rectsHit(front!, p, 0))) continue;
        }
        if (checks >= maxChecks) {
          if (!best) reason = 'walkway';
          break;
        }
        checks++;
        const after = walkState(g, walkMap(g, [...placedRects, r], radius, unknownBlocked), minCells, keep);
        if (after.big > state.big || (state.keepOk && !after.keepOk)) {
          reason = 'walkway';
          continue;
        }
        const value = c.score + after.area;
        if (!best || q6(value) > q6(best.value)) best = { c, front, after, value };
        if (++passed >= pick) break;
      }
      if (best) {
        const { c, front, after } = best;
        const r = c.rect;
        state = after;
        placedRects.push(r);
        if (front) clearRects.push(front);
        byId.set(it.id, r);
        // 'lh': z mirrored, the front stays the item's local +z (engine models face +Z): yaw π − y, not −y.
        const yaw = wrapPi(zs > 0 ? r.yaw : Math.PI - r.yaw);
        placed.push({
          id: it.id,
          kind,
          position: [r.x, floorY, zs * r.z + 0],
          yawRad: yaw,
          rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
          footprint: corners(r).map(([x, z]) => [x, zs * z + 0] as [number, number]),
          wall: c.wall,
          unknownShare: c.unknown,
        });
      } else skipped.push({ id: it.id, reason });
    }
    return { version: 'room-arrange-v0', placed, skipped, walkableM2: { before: empty.area, after: state.area } };
  };

  // Greedy order can waste room (an early item takes the only spot a later, bigger one fits). Second chance:
  // each item that did not fit goes first once; the order that places more items wins.
  let seq = order;
  let best = run(seq);
  const tried = new Set<string>();
  for (let round = 0; round < order.length; round++) {
    const miss = best.skipped.find((q) => (q.reason === 'no-space' || q.reason === 'walkway') && !tried.has(q.id));
    if (!miss) break;
    tried.add(miss.id);
    const k = seq.findIndex((e) => e.it.id === miss.id);
    const alt = [seq[k]!, ...seq.filter((_, i) => i !== k)];
    const r = run(alt);
    if (r.placed.length > best.placed.length) (best = r), (seq = alt);
  }
  return best;
}

// ---------------------------------------------------------------------------
// AI step: a prompt for any LLM and a strict check of its answer.

/** JSON schema of the answer (for providers with structured output). */
export const ARRANGE_HINTS_SCHEMA = {
  type: 'object',
  properties: {
    hints: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          kind: { type: 'string', enum: ['wall', 'corner', 'center', 'floor'] },
          wall: { type: 'integer', minimum: 0 },
          near: { type: 'string' },
          face: { type: 'string' },
          skip: { type: 'boolean' },
          order: { type: 'integer' },
        },
        required: ['id'],
        additionalProperties: false,
      },
    },
  },
  required: ['hints'],
  additionalProperties: false,
} as const;

const f2 = (x: number) => (Math.round(x * 100) / 100).toString();

/**
 * Text for an LLM: the room (walls, real furniture, free floor) and the items,
 * and how to answer. `style` is the player's or game's wish in any language
 * ("cosy", "a reading corner by the window wall"). Coordinates are rounded to
 * centimetres; nothing but geometry and item names leaves the device.
 */
export function arrangePrompt(g: RoomGeometry, items: readonly ArrangeItem[], style = ''): string {
  const lines: string[] = [];
  lines.push('You arrange virtual items in a real room for an AR game. Choose a pleasant, practical layout.');
  lines.push('Code checks geometry (walls, real furniture, walkways); you only give style hints.');
  lines.push('');
  lines.push('Room (metres, floor plane x/z):');
  g.walls.forEach((w, i) => {
    const len = hyp(w.to[0] - w.from[0], w.to[1] - w.from[1]);
    lines.push(`- wall ${i}: ${f2(len)} m long, from (${f2(w.from[0])}, ${f2(w.from[1])}) to (${f2(w.to[0])}, ${f2(w.to[1])})`);
  });
  g.obstacles.forEach((b, i) => {
    lines.push(`- real furniture ${i}: ${f2(b.max[0] - b.min[0])} x ${f2(b.max[2] - b.min[2])} m, ${f2(b.max[1] - (g.floor?.y ?? 0))} m high, centre (${f2((b.min[0] + b.max[0]) / 2)}, ${f2((b.min[2] + b.max[2]) / 2)})`);
  });
  if (g.grid) {
    const free = g.grid.cells.reduce((s, c) => s + (c === FREE ? 1 : 0), 0) * g.grid.cellM * g.grid.cellM;
    lines.push(`- free floor seen: ${f2(free)} m2`);
  }
  lines.push('');
  lines.push('Items (width x depth x height, m):');
  for (const it of items) {
    const tags = it.tags?.length ? `, tags: ${it.tags.join(', ')}` : '';
    lines.push(`- ${JSON.stringify(it.id)}: ${f2(it.size[0])} x ${f2(it.size[2])} x ${f2(it.size[1])}, kind ${it.kind ?? 'floor'}${tags}`);
  }
  if (style.trim()) {
    lines.push('');
    lines.push(`Wish: ${style.trim()}`);
  }
  lines.push('');
  lines.push('Answer with JSON only: {"hints":[{"id":"...","kind":"wall|corner|center|floor","wall":0,"near":"other id","face":"other id","skip":false,"order":0}]}.');
  lines.push('All fields but id are optional. kind: wall = back against a wall, corner, center = middle of the room, floor = out of the way. order: lower is placed first. skip: leave it out (too many items, does not fit the style).');
  return lines.join('\n');
}

/**
 * Check an LLM answer (text, possibly in a ```json block) and keep only valid
 * hints: known ids, known kinds, existing walls, near/face to another known
 * item. Never throws; problems go to `warnings`.
 */
export function parseArrangeHints(text: string, items: readonly ArrangeItem[], g: RoomGeometry): { hints: ArrangeHint[]; warnings: string[] } {
  const warnings: string[] = [];
  const ids = new Set(items.map((i) => i.id));
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  let root: unknown;
  try {
    root = start >= 0 && end > start ? JSON.parse(text.slice(start, end + 1)) : undefined;
  } catch {
    root = undefined;
  }
  const list = root && typeof root === 'object' && Array.isArray((root as { hints?: unknown }).hints) ? ((root as { hints: unknown[] }).hints) : null;
  if (!list) return { hints: [], warnings: ['no JSON with a "hints" array'] };
  const kinds = new Set(['wall', 'corner', 'center', 'floor']);
  const out: ArrangeHint[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') {
      warnings.push('hint is not an object');
      continue;
    }
    const r = raw as Record<string, unknown>;
    const id = r.id;
    if (typeof id !== 'string' || !ids.has(id)) {
      warnings.push(typeof id === 'string' ? `unknown item ${JSON.stringify(id)}` : 'hint without a string id');
      continue;
    }
    if (seen.has(id)) {
      warnings.push(`${id}: repeated, first kept`);
      continue;
    }
    seen.add(id);
    const h: ArrangeHint = { id };
    if (r.kind !== undefined) {
      if (typeof r.kind === 'string' && kinds.has(r.kind)) h.kind = r.kind as ArrangeKind;
      else warnings.push(`${id}: bad kind`);
    }
    if (r.wall !== undefined) {
      if (typeof r.wall === 'number' && Number.isInteger(r.wall) && r.wall >= 0 && r.wall < g.walls.length) h.wall = r.wall;
      else warnings.push(`${id}: no such wall`);
    }
    for (const key of ['near', 'face'] as const) {
      const v = r[key];
      if (v === undefined || v === null) continue;
      if (typeof v === 'string' && ids.has(v) && v !== id) h[key] = v;
      else warnings.push(`${id}: bad ${key}`);
    }
    if (r.skip !== undefined) {
      if (typeof r.skip === 'boolean') h.skip = r.skip;
      else warnings.push(`${id}: bad skip`);
    }
    if (r.order !== undefined) {
      if (typeof r.order === 'number' && Number.isFinite(r.order)) h.order = r.order;
      else warnings.push(`${id}: bad order`);
    }
    out.push(h);
  }
  return { hints: out, warnings };
}
