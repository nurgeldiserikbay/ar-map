import { describe, expect, it } from 'vitest';
import { FREE, OBSTACLE, type RoomGeometry } from '../src/room-geometry.ts';
import { FireflyGame, withSolids, type GameSolid } from '../src/room-game.ts';
import { insideBox, roomColliders } from '../src/room-colliders.ts';
import { buildNavGrid, canStand, lineWalkable } from '../src/room-nav.ts';

/** Room x −3..3, z −4..2 (cells 0.1 m), all floor seen; a sofa x −1..1, z −2.2..−1.8 (0.45 m high); walls around. */
function room(): RoomGeometry {
  const cellM = 0.1;
  const cols = 60;
  const rows = 60;
  const cells = new Uint8Array(cols * rows).fill(FREE);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = -3 + (i + 0.5) * cellM;
      const z = -4 + (j + 0.5) * cellM;
      if (Math.abs(z + 2) < 0.2 && x > -1 && x < 1) cells[j * cols + i] = OBSTACLE;
    }
  const wall = (normal: [number, number], d: number, from: [number, number], to: [number, number]) => ({ normal, d, from, to, yMin: 0, yMax: 2.5, points: 50, rmsM: 0.01 });
  return {
    version: 'room-geometry-v0',
    points: { used: 900, total: 900 },
    floor: { y: 0, points: 500 },
    ceiling: null,
    walls: [wall([-1, 0], -3, [3, -4], [3, 2]), wall([1, 0], -3, [-3, -4], [-3, 2]), wall([0, 1], -4, [-3, -4], [3, -4]), wall([0, -1], -2, [-3, 2], [3, 2])],
    obstacles: [{ min: [-1, 0, -2.2], max: [1, 0.45, -1.8], points: 40 }],
    grid: { cellM, x0: -3, z0: -4, cols, rows, cells },
  };
}

/** A player that always heads for the nearest firefly left. */
function play(game: FireflyGame, maxS = 200): number {
  let t = 0;
  while (game.state().status === 'playing' && t < maxS) {
    const s = game.state();
    if (s.pet.path.length <= 1) {
      const left = s.fireflies.filter((f) => !f.caught);
      left.sort((a, b) => Math.hypot(a.position[0] - s.pet.position[0], a.position[2] - s.pet.position[2]) - Math.hypot(b.position[0] - s.pet.position[0], b.position[2] - s.pet.position[2]));
      if (left[0]) game.goTo(left[0].position[0], left[0].position[2]);
    }
    game.step(0.05);
    t += 0.05;
  }
  return t;
}

describe('firefly game on a real room', () => {
  it('puts fireflies on reachable floor, spread out, never inside real furniture, half of them by furniture', () => {
    const g = new FireflyGame(room(), [], { seed: 3 });
    const s = g.state();
    expect(s.total).toBe(8);
    const nav = buildNavGrid(room(), { agentRadiusM: 0.15 })!;
    const boxes = roomColliders(room()).filter((b) => b.kind === 'obstacle');
    for (const f of s.fireflies) {
      // Hovering within 0.1 m of walkable floor (fireflies sway around their spot).
      const near = [[0, 0], [0.1, 0], [-0.1, 0], [0, 0.1], [0, -0.1]].some(([dx, dz]) => canStand(nav, f.position[0] + dx!, f.position[2] + dz!));
      expect(near).toBe(true);
      expect(boxes.some((b) => insideBox(b, f.position))).toBe(false);
      expect(f.position[1]).toBeGreaterThan(0.15);
    }
    for (let a = 0; a < s.fireflies.length; a++)
      for (let b = a + 1; b < s.fireflies.length; b++) {
        const p = s.fireflies[a]!.position;
        const q = s.fireflies[b]!.position;
        expect(Math.hypot(p[0] - q[0], p[2] - q[2])).toBeGreaterThan(0.25);
      }
    expect(s.fireflies.filter((f) => f.nearFurniture).length).toBeGreaterThanOrEqual(3);
    expect(s.robot).not.toBeNull();
  });

  it('the pet walks around the sofa, never through it', () => {
    const g = new FireflyGame(room(), [], { seed: 1, noRobot: true });
    expect(g.goTo(0, -3)).toBe(true);
    const nav = buildNavGrid(room(), { agentRadiusM: 0.15 })!;
    const path = g.state().pet.path;
    for (let k = 1; k < path.length; k++) expect(lineWalkable(nav, path[k - 1]!, path[k]!)).toBe(true);
    for (let k = 0; k < 100; k++) {
      g.step(0.05);
      const p = g.state().pet.position;
      expect(Math.abs(p[2] + 2) < 0.2 && Math.abs(p[0]) < 1).toBe(false);
    }
  });

  it('a simple player catches every firefly in time without the robot', () => {
    const g = new FireflyGame(room(), [], { seed: 5, noRobot: true });
    const events: string[] = [];
    let t = 0;
    while (g.state().status === 'playing' && t < 200) {
      const s = g.state();
      if (s.pet.path.length <= 1) {
        const left = s.fireflies.filter((f) => !f.caught).sort((a, b) => Math.hypot(a.position[0] - s.pet.position[0], a.position[2] - s.pet.position[2]) - Math.hypot(b.position[0] - s.pet.position[0], b.position[2] - s.pet.position[2]));
        if (left[0]) g.goTo(left[0].position[0], left[0].position[2]);
      }
      events.push(...g.step(0.05).map((e) => e.type));
      t += 0.05;
    }
    expect(g.state().status).toBe('won');
    expect(g.state().score).toBe(8);
    expect(events.filter((e) => e === 'caught').length).toBe(8);
    expect(events).toContain('fled'); // shy ones fly off once
    expect(t).toBeLessThan(90);
  });

  it('the robot chases a pet that stands still and takes its lives', () => {
    const g = new FireflyGame(room(), [], { seed: 2, robotSightM: 20, durationS: 300 });
    const bumps: number[] = [];
    for (let t = 0; t < 120 && g.state().status === 'playing'; t += 0.05) for (const e of g.step(0.05)) if (e.type === 'bump') bumps.push(e.livesLeft);
    expect(bumps).toEqual([2, 1, 0]);
    expect(g.state().status).toBe('lost');
  });

  it('items placed in the room are solid: no standing on them, fireflies under them move out', () => {
    const base = new FireflyGame(room(), [], { seed: 4, noRobot: true });
    const f = base.state().fireflies[0]!.position;
    // A wardrobe right over the first firefly.
    const solid: GameSolid = { footprint: [[f[0] - 0.5, f[2] - 0.3], [f[0] + 0.5, f[2] - 0.3], [f[0] + 0.5, f[2] + 0.3], [f[0] - 0.5, f[2] + 0.3]], height: 1.9 };
    const nav = buildNavGrid(withSolids(room(), [solid]), { agentRadiusM: 0.15 })!;
    expect(canStand(nav, f[0], f[2])).toBe(false);
    base.setRoom(room(), [solid]);
    const moved = base.state().fireflies[0]!.position;
    expect(Math.hypot(moved[0] - f[0], moved[2] - f[2])).toBeGreaterThan(0.25);
    expect(base.goTo(moved[0], moved[2])).toBe(true);
  });

  it('is the same game for the same seed, and a different one for another seed', () => {
    const a = new FireflyGame(room(), [], { seed: 9 });
    const b = new FireflyGame(room(), [], { seed: 9 });
    const c = new FireflyGame(room(), [], { seed: 10 });
    play(a, 20);
    play(b, 20);
    expect(a.state()).toEqual(b.state());
    expect(c.state().fireflies.map((f) => f.position)).not.toEqual(new FireflyGame(room(), [], { seed: 9 }).state().fireflies.map((f) => f.position));
  });

  it('runs out of time', () => {
    const g = new FireflyGame(room(), [], { seed: 1, durationS: 3, noRobot: true });
    const ev = [];
    for (let k = 0; k < 80; k++) ev.push(...g.step(0.05));
    expect(g.state().status).toBe('lost');
    expect(ev).toContainEqual({ type: 'lost', why: 'time' });
  });
});
