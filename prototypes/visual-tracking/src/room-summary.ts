/**
 * Short numeric summary of a room geometry for device reports (lab.html):
 * what can be checked against a tape measure in the real room. Numbers only,
 * no map points (the report never carries the map).
 */
import { FREE, OBSTACLE, OUTSIDE, type RoomGeometry } from './room-geometry.ts';

export interface RoomSummary {
  /** Map points used / total. */
  points: { used: number; total: number };
  floorY: number | null;
  /** Ceiling height above the floor, m. */
  heightM: number | null;
  walls: { normal: [number, number]; d: number; lengthM: number; topM: number; rmsCm: number; points: number }[];
  /** Distances between opposite (anti-parallel within 10°) walls, m: the room's width and length. */
  spansM: number[];
  obstacles: { size: [number, number, number]; centre: [number, number]; points: number }[];
  /** Share of the grid area: free floor, obstacles, outside, unknown. */
  grid: { free: number; obstacle: number; outside: number; unknown: number; areaM2: number } | null;
  buildMs: number;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function summarizeRoom(g: RoomGeometry, buildMs: number): RoomSummary {
  const walls = g.walls.map((w) => ({
    normal: [r3(w.normal[0]), r3(w.normal[1])] as [number, number],
    d: r3(w.d),
    lengthM: r3(Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1])),
    topM: r3(w.yMax - (g.floor?.y ?? 0)),
    rmsCm: Math.round(w.rmsM * 1000) / 10,
    points: w.points,
  }));
  const spansM: number[] = [];
  const cos10 = Math.cos((10 * Math.PI) / 180);
  for (let i = 0; i < g.walls.length; i++)
    for (let j = i + 1; j < g.walls.length; j++) {
      const a = g.walls[i]!;
      const b = g.walls[j]!;
      // Plane n·(x, z) = d with n into the room: for opposite walls n_b ≈ −n_a and the gap is |d_a + d_b|.
      if (a.normal[0] * b.normal[0] + a.normal[1] * b.normal[1] < -cos10) spansM.push(r3(Math.abs(a.d + b.d)));
    }
  let grid: RoomSummary['grid'] = null;
  if (g.grid) {
    const n = g.grid.cells.length;
    const count = [0, 0, 0, 0];
    for (const c of g.grid.cells) count[c === FREE ? 1 : c === OBSTACLE ? 2 : c === OUTSIDE ? 3 : 0]!++;
    const share = (k: number) => Math.round((count[k]! / Math.max(1, n)) * 1000) / 1000;
    grid = { free: share(1), obstacle: share(2), outside: share(3), unknown: share(0), areaM2: r3(n * g.grid.cellM * g.grid.cellM) };
  }
  return {
    points: g.points,
    floorY: g.floor ? r3(g.floor.y) : null,
    heightM: g.floor && g.ceiling ? r3(g.ceiling.y - g.floor.y) : null,
    walls,
    spansM: spansM.sort((a, b) => a - b),
    obstacles: g.obstacles.map((o) => ({
      size: [r3(o.max[0] - o.min[0]), r3(o.max[1] - o.min[1]), r3(o.max[2] - o.min[2])],
      centre: [r3((o.max[0] + o.min[0]) / 2), r3((o.max[2] + o.min[2]) / 2)],
      points: o.points,
    })),
    grid,
    buildMs: Math.round(buildMs * 10) / 10,
  };
}

/** One line for the lab log. */
export function roomLine(s: RoomSummary): string {
  const spans = s.spansM.length ? s.spansM.map((x) => x.toFixed(2)).join(' × ') + ' м' : 'нет пар стен';
  const obs = s.obstacles.map((o) => o.size.map((x) => x.toFixed(2)).join('×')).join(', ') || '—';
  return (
    `комната: стен ${s.walls.length}, между стенами ${spans}, высота ${s.heightM?.toFixed(2) ?? '—'} м, ` +
    `предметы ${s.obstacles.length} (${obs} м), пол свободен ${s.grid ? Math.round(s.grid.free * 100) : '—'} %, ` +
    `неизвестно ${s.grid ? Math.round(s.grid.unknown * 100) : '—'} %, точек ${s.points.used}, ${s.buildMs} мс`
  );
}
