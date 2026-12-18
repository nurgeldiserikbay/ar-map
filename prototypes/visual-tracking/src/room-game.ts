/**
 * «Светлячки» — a small demo game on the AR Map room features, engine-free.
 *
 * The player's pet walks on the real floor (room-nav paths around real
 * furniture, walls and the items placed by room-arrange) and catches glowing
 * fireflies that hover in the room. Fireflies never sit inside real furniture
 * (room-colliders): one over a sofa hovers above its top. A shy firefly flies
 * off once when the pet comes close. A robot vacuum cleaner wanders the free
 * floor and chases the pet when it sees it; a bump costs a life. Catch all
 * fireflies before the time runs out.
 *
 * Map frame (RH, +Y up), metres; the floor is (x, z). The game draws nothing:
 * the page (web demo) or the engine (Unity PhoneTest) renders `state()`, and
 * hides what is behind the real room with the room occluder / room geometry.
 * Deterministic for a seed.
 */
import { insideBox, roomColliders, type BoxCollider } from './room-colliders.ts';
import { OBSTACLE, type RoomGeometry } from './room-geometry.ts';
import { buildNavGrid, canStand, findPath, lineWalkable, type NavGrid } from './room-nav.ts';
import type { Vec3 } from './geometry.ts';

export interface GameOptions {
  seed?: number;
  /** Fireflies to catch. Default 8. */
  fireflies?: number;
  /** Seconds. Default 90. */
  durationS?: number;
  lives?: number;
  /** Where the pet starts, map (x, z). Default the marker (0, 0). */
  start?: [number, number];
  /** m/s. Default 1.2. */
  petSpeed?: number;
  /** m/s while wandering / chasing. Defaults 0.5 / 0.8. */
  robotSpeed?: number;
  robotChaseSpeed?: number;
  /** How close the robot must be to start a chase (and see the pet), m. Default 2.5. */
  robotSightM?: number;
  /** Pet–firefly distance on the floor for a catch, m. Default 0.4. */
  catchM?: number;
  /** Pet–robot distance for a bump, m. Default 0.35. */
  bumpM?: number;
  /** No robot (an easier game, or a room too small for one). */
  noRobot?: boolean;
}

/** Extra solid things on the floor, e.g. items placed by arrangeRoom: footprint (x, z) corners and height, m. */
export interface GameSolid {
  footprint: [number, number][];
  height: number;
}

export interface Firefly {
  id: number;
  /** Current centre, map frame. */
  position: Vec3;
  caught: boolean;
  /** Still able to fly off once when the pet comes close. */
  shy: boolean;
  /** Seen only from some sides: the spot is next to real furniture. */
  nearFurniture: boolean;
}

export type GameStatus = 'playing' | 'won' | 'lost';
export type GameEvent = { type: 'caught'; id: number } | { type: 'fled'; id: number } | { type: 'bump'; livesLeft: number } | { type: 'won' } | { type: 'lost'; why: 'time' | 'lives' };

export interface GameState {
  status: GameStatus;
  timeLeftS: number;
  score: number;
  total: number;
  lives: number;
  pet: { position: Vec3; headingRad: number; path: [number, number][]; stunnedS: number };
  robot: { position: Vec3; headingRad: number; chasing: boolean } | null;
  fireflies: Firefly[];
}

interface Walker {
  x: number;
  z: number;
  heading: number;
  path: [number, number][];
}

interface Fly {
  id: number;
  /** Anchor on the floor (x, z) and the hover height. */
  x: number;
  z: number;
  y: number;
  phase: number;
  caught: boolean;
  shy: boolean;
  near: boolean;
  /** Flight to a new spot: from, to, progress 0..1. */
  flight: { from: Vec3; to: Vec3; t: number; len: number } | null;
}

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

const inPoly = (x: number, z: number, poly: [number, number][]) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!;
    const [xj, zj] = poly[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};

/** The room with extra solids: their cells become obstacles, their boxes join the obstacles. */
export function withSolids(g: RoomGeometry, solids: readonly GameSolid[]): RoomGeometry {
  if (!solids.length) return g;
  const floorY = g.floor?.y ?? 0;
  const obstacles = [...g.obstacles];
  let grid = g.grid;
  if (grid) {
    const cells = grid.cells.slice();
    for (const s of solids)
      for (let j = 0; j < grid.rows; j++)
        for (let i = 0; i < grid.cols; i++) {
          const x = grid.x0 + (i + 0.5) * grid.cellM;
          const z = grid.z0 + (j + 0.5) * grid.cellM;
          if (inPoly(x, z, s.footprint)) cells[j * grid.cols + i] = OBSTACLE;
        }
    grid = { ...grid, cells };
  }
  for (const s of solids) {
    const xs = s.footprint.map((p) => p[0]);
    const zs = s.footprint.map((p) => p[1]);
    obstacles.push({ min: [Math.min(...xs), floorY, Math.min(...zs)], max: [Math.max(...xs), floorY + s.height, Math.max(...zs)], points: 0 });
  }
  return { ...g, obstacles, grid };
}

export class FireflyGame {
  readonly options: Required<Omit<GameOptions, 'start'>> & { start: [number, number] };
  private nav: NavGrid | null = null;
  private colliders: BoxCollider[] = [];
  private floorY = 0;
  private reach: Uint8Array | null = null;
  private rand: () => number;
  private pet: Walker;
  private robot: (Walker & { chasing: boolean; replanS: number; restS: number }) | null = null;
  private flies: Fly[] = [];
  private t = 0;
  private lives: number;
  private stunned = 0;
  private status: GameStatus = 'playing';
  private events: GameEvent[] = [];

  /** Starts a game in this room. `solids`: items placed in the room (arrangeRoom footprints) the pet walks around. */
  constructor(g: RoomGeometry, solids: readonly GameSolid[] = [], o: GameOptions = {}) {
    this.options = {
      seed: o.seed ?? 1,
      fireflies: o.fireflies ?? 8,
      durationS: o.durationS ?? 90,
      lives: o.lives ?? 3,
      start: o.start ?? [0, 0],
      petSpeed: o.petSpeed ?? 1.2,
      robotSpeed: o.robotSpeed ?? 0.5,
      robotChaseSpeed: o.robotChaseSpeed ?? 0.8,
      robotSightM: o.robotSightM ?? 2.5,
      catchM: o.catchM ?? 0.4,
      bumpM: o.bumpM ?? 0.35,
      noRobot: o.noRobot ?? false,
    };
    this.rand = rng(this.options.seed);
    this.lives = this.options.lives;
    const [sx, sz] = this.options.start;
    this.pet = { x: sx, z: sz, heading: 0, path: [] };
    this.setRoom(g, solids);
    this.spawn();
  }

  /** The room changed (the map grew, items were rearranged): new paths, fireflies stay where they are. */
  setRoom(g: RoomGeometry, solids: readonly GameSolid[] = []): void {
    const room = withSolids(g, solids);
    this.floorY = room.floor?.y ?? 0;
    this.nav = buildNavGrid(room, { agentRadiusM: 0.15 });
    this.colliders = roomColliders(room).filter((b) => b.kind === 'obstacle');
    this.reach = this.nav ? this.reachable(this.nav, this.pet.x, this.pet.z) : null;
    // Walkers on a spot that became solid: step to the nearest free floor.
    for (const w of [this.pet, this.robot]) {
      if (!w || !this.nav || canStand(this.nav, w.x, w.z)) continue;
      const p = findPath(this.nav, [w.x, w.z], [w.x, w.z], 1);
      if (p) [w.x, w.z] = p.points[0]!;
      w.path = [];
    }
    if (this.pet.path.length) this.goTo(...this.pet.path[this.pet.path.length - 1]!);
    // A firefly the pet can no longer reach (an item now stands there): to the nearest reachable spot.
    const cells = this.reachableCells();
    for (const f of this.flies) {
      if (f.caught || !cells.length || this.canReach(f.x, f.z)) continue;
      let best = cells[0]!;
      for (const c of cells) if (Math.hypot(c[0] - f.x, c[1] - f.z) < Math.hypot(best[0] - f.x, best[1] - f.z)) best = c;
      [f.x, f.z] = best;
      f.y = this.hoverY(f.x, f.z);
      f.near = this.nearFurniture(f.x, f.z);
      f.flight = null;
    }
  }

  /** Can the pet get within catching distance of (x, z)? */
  private canReach(x: number, z: number): boolean {
    const n = this.nav;
    if (!n || !this.reach) return false;
    const R = Math.ceil(this.options.catchM / n.cellM);
    const ci = Math.floor((x - n.x0) / n.cellM);
    const cj = Math.floor((z - n.z0) / n.cellM);
    for (let dj = -R; dj <= R; dj++)
      for (let di = -R; di <= R; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= n.cols || j >= n.rows || !this.reach[j * n.cols + i]) continue;
        if (Math.hypot(n.x0 + (i + 0.5) * n.cellM - x, n.z0 + (j + 0.5) * n.cellM - z) < this.options.catchM * 0.9) return true;
      }
    return false;
  }

  /** Sends the pet to (x, z) on the floor. False when there is no way there. */
  goTo(x: number, z: number): boolean {
    if (!this.nav || this.status !== 'playing') return false;
    const p = findPath(this.nav, [this.pet.x, this.pet.z], [x, z], 0.6);
    if (!p) return false;
    this.pet.path = p.points.slice(1);
    return true;
  }

  /** Advances the game by dt seconds; returns what happened. */
  step(dt: number): GameEvent[] {
    this.events = [];
    if (this.status !== 'playing' || dt <= 0) return this.events;
    dt = Math.min(dt, 0.1);
    this.t += dt;
    this.stunned = Math.max(0, this.stunned - dt);
    if (this.stunned <= 0) this.walk(this.pet, this.options.petSpeed * dt);
    this.stepFlies(dt);
    this.stepRobot(dt);
    const left = this.flies.filter((f) => !f.caught).length;
    if (left === 0) this.finish('won');
    else if (this.lives <= 0) this.finish('lost', 'lives');
    else if (this.t >= this.options.durationS) this.finish('lost', 'time');
    return this.events;
  }

  state(): GameState {
    return {
      status: this.status,
      timeLeftS: Math.max(0, this.options.durationS - this.t),
      score: this.flies.filter((f) => f.caught).length,
      total: this.flies.length,
      lives: this.lives,
      pet: { position: [this.pet.x, this.floorY, this.pet.z], headingRad: this.pet.heading, path: [[this.pet.x, this.pet.z], ...this.pet.path], stunnedS: this.stunned },
      robot: this.robot ? { position: [this.robot.x, this.floorY, this.robot.z], headingRad: this.robot.heading, chasing: this.robot.chasing } : null,
      fireflies: this.flies.map((f) => ({ id: f.id, position: this.flyPos(f), caught: f.caught, shy: f.shy, nearFurniture: f.near })),
    };
  }

  // ------------------------------------------------------------ internals

  private finish(s: 'won' | 'lost', why?: 'time' | 'lives'): void {
    this.status = s;
    this.events.push(s === 'won' ? { type: 'won' } : { type: 'lost', why: why! });
  }

  /** Flood fill of walkable cells from (x, z). */
  private reachable(n: NavGrid, x: number, z: number): Uint8Array {
    const out = new Uint8Array(n.cols * n.rows);
    const p = findPath(n, [x, z], [x, z], 1);
    if (!p) return out;
    const i0 = Math.floor((p.points[0]![0] - n.x0) / n.cellM);
    const j0 = Math.floor((p.points[0]![1] - n.z0) / n.cellM);
    const q = [j0 * n.cols + i0];
    out[q[0]!] = 1;
    while (q.length) {
      const k = q.pop()!;
      const i = k % n.cols;
      const j = (k - i) / n.cols;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= n.cols || nj >= n.rows) continue;
        const nk = nj * n.cols + ni;
        if (out[nk] || !(n.cost[nk]! > 0)) continue;
        out[nk] = 1;
        q.push(nk);
      }
    }
    return out;
  }

  private reachableCells(): [number, number][] {
    const n = this.nav;
    if (!n || !this.reach) return [];
    const out: [number, number][] = [];
    // Prefer seen floor (cost 1); unseen floor only if there is little else.
    for (const seenOnly of [true, false]) {
      for (let k = 0; k < this.reach.length; k++)
        if (this.reach[k] && (!seenOnly || n.cost[k] === 1)) out.push([n.x0 + ((k % n.cols) + 0.5) * n.cellM, n.z0 + (Math.floor(k / n.cols) + 0.5) * n.cellM]);
      if (out.length >= 40) break;
      out.length = 0;
    }
    return out;
  }

  private nearFurniture(x: number, z: number): boolean {
    return this.colliders.some((b) => Math.abs(x - b.center[0]) < b.halfExtents[0] + 0.5 && Math.abs(z - b.center[2]) < b.halfExtents[2] + 0.5);
  }

  /** Hover height at (x, z): 0.3–0.9 m, and never inside real furniture (then just above it). */
  private hoverY(x: number, z: number): number {
    let y = this.floorY + 0.3 + 0.6 * this.rand();
    for (const b of this.colliders) if (insideBox(b, [x, y, z]) || insideBox(b, [x, y - 0.12, z])) y = b.center[1] + b.halfExtents[1] + 0.15;
    return y;
  }

  private spawn(): void {
    const cells = this.reachableCells();
    const [sx, sz] = this.options.start;
    const away = cells.filter((c) => Math.hypot(c[0] - sx, c[1] - sz) > 1.2);
    const pool = away.length >= this.options.fireflies ? away : cells;
    const picked: [number, number][] = [];
    // Half by furniture (hidden from some sides), half anywhere; spread out.
    const near = pool.filter((c) => this.nearFurniture(c[0], c[1]));
    for (let k = 0; k < this.options.fireflies; k++) {
      const from = k % 2 === 0 && near.length ? near : pool;
      for (let tries = 0; tries < 60; tries++) {
        const c = from[Math.floor(this.rand() * from.length)];
        if (!c) break;
        const minGap = tries < 40 ? 0.8 : 0.3;
        if (picked.some((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) < minGap)) continue;
        picked.push(c);
        break;
      }
    }
    this.flies = picked.map((c, id) => ({ id, x: c[0], z: c[1], y: this.hoverY(c[0], c[1]), phase: this.rand() * Math.PI * 2, caught: false, shy: id % 3 === 1, near: this.nearFurniture(c[0], c[1]), flight: null }));
    if (this.options.noRobot || !cells.length) return;
    // The robot starts as far from the pet as it can.
    let far = cells[0]!;
    for (const c of cells) if (Math.hypot(c[0] - sx, c[1] - sz) > Math.hypot(far[0] - sx, far[1] - sz)) far = c;
    if (Math.hypot(far[0] - sx, far[1] - sz) < 1.5) return;
    this.robot = { x: far[0], z: far[1], heading: 0, path: [], chasing: false, replanS: 0, restS: 1 };
  }

  private flyPos(f: Fly): Vec3 {
    if (f.flight) {
      const { from, to, t } = f.flight;
      const arc = Math.sin(Math.PI * t) * 0.4;
      return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t + arc, from[2] + (to[2] - from[2]) * t];
    }
    const w = this.t * 1.7 + f.phase;
    return [f.x + 0.08 * Math.cos(w), f.y + 0.05 * Math.sin(2 * w), f.z + 0.08 * Math.sin(w)];
  }

  private stepFlies(dt: number): void {
    for (const f of this.flies) {
      if (f.caught) continue;
      if (f.flight) {
        f.flight.t = Math.min(1, f.flight.t + (1.5 * dt) / Math.max(0.3, f.flight.len));
        if (f.flight.t >= 1) f.flight = null;
        continue;
      }
      const d = Math.hypot(f.x - this.pet.x, f.z - this.pet.z);
      if (d < this.options.catchM && this.stunned <= 0) {
        f.caught = true;
        this.events.push({ type: 'caught', id: f.id });
      } else if (f.shy && d < 1.0) {
        // Flies off once: to a reachable spot 1.5–3 m away from the pet.
        const cells = this.reachableCells().filter((c) => {
          const dp = Math.hypot(c[0] - this.pet.x, c[1] - this.pet.z);
          return dp > 1.5 && dp < 3 && Math.hypot(c[0] - f.x, c[1] - f.z) < 3;
        });
        f.shy = false;
        const c = cells[Math.floor(this.rand() * cells.length)];
        if (!c) continue;
        const from = this.flyPos(f);
        f.x = c[0];
        f.z = c[1];
        f.y = this.hoverY(c[0], c[1]);
        f.near = this.nearFurniture(c[0], c[1]);
        const to: Vec3 = [f.x, f.y, f.z];
        f.flight = { from, to, t: 0, len: Math.hypot(to[0] - from[0], to[2] - from[2]) };
        this.events.push({ type: 'fled', id: f.id });
      }
    }
  }

  private stepRobot(dt: number): void {
    const r = this.robot;
    const n = this.nav;
    if (!r || !n) return;
    if (r.restS > 0) {
      r.restS -= dt;
      return;
    }
    const d = Math.hypot(r.x - this.pet.x, r.z - this.pet.z);
    const sees = d < this.options.robotSightM && this.stunned <= 0 && lineWalkable(n, [r.x, r.z], [this.pet.x, this.pet.z]);
    r.replanS -= dt;
    if (sees && r.replanS <= 0) {
      r.chasing = true;
      r.replanS = 0.5;
      const p = findPath(n, [r.x, r.z], [this.pet.x, this.pet.z], 0.6);
      r.path = p ? p.points.slice(1) : [];
    } else if (!r.path.length) {
      r.chasing = false;
      const cells = this.reachableCells();
      const c = cells[Math.floor(this.rand() * cells.length)];
      const p = c ? findPath(n, [r.x, r.z], c, 0.6) : null;
      r.path = p ? p.points.slice(1) : [];
      if (!r.path.length) r.restS = 1;
    }
    this.walk(r, (r.chasing ? this.options.robotChaseSpeed : this.options.robotSpeed) * dt);
    if (this.stunned <= 0 && Math.hypot(r.x - this.pet.x, r.z - this.pet.z) < this.options.bumpM) {
      this.lives--;
      this.stunned = 1.5;
      this.pet.path = [];
      r.chasing = false;
      r.path = [];
      r.restS = 2.5;
      this.events.push({ type: 'bump', livesLeft: this.lives });
    }
  }

  private walk(w: Walker, dist: number): void {
    while (dist > 1e-9 && w.path.length) {
      const [tx, tz] = w.path[0]!;
      const dx = tx - w.x;
      const dz = tz - w.z;
      const len = Math.hypot(dx, dz);
      if (len > 1e-6) w.heading = Math.atan2(dx, dz);
      if (len <= dist) {
        w.x = tx;
        w.z = tz;
        w.path.shift();
        dist -= len;
      } else {
        w.x += (dx / len) * dist;
        w.z += (dz / len) * dist;
        dist = 0;
      }
    }
  }
}
