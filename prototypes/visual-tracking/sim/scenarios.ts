import type { TrackerConfig } from '../src/tracker.ts';
/**
 * SYNTHETIC scenarios with ground truth: hand-held walks around a room with a
 * printed marker on the floor at the map origin, plus negative fixtures
 * (ADR P0-07 acceptance list). The map frame of the tracker coincides with
 * the world frame here because the marker lies at the origin with yaw 0.
 */
import { dimScene, floorMarker, movingBox, room, street, streetGround, type Quad, type Scene } from './scene.ts';
import { GaitTrajectory, Trajectory, type Waypoint } from './trajectory.ts';
import type { Vec3 } from '../src/geometry.ts';

export const MARKER_ID = 7;
export const MARKER_SIZE_M = 0.18;
const H = 1.35;
const O: Vec3 = [0, 0, 0];

export interface Scenario {
  name: string;
  description: string;
  /** 'core': the original P0-07 list; 'extended': larger areas and recovery cases added for VIO / loop closure. */
  group?: 'core' | 'extended';
  scene: Scene;
  traj: Trajectory;
  /** Seconds with no frames delivered (sensor interruption). */
  gaps?: [number, number][];
  /** Seconds where the lens is covered (near-black frames, e.g. a finger or a pocket). */
  cover?: [number, number][];
  /** Seconds where the image is motion-blurred (exposure in ms). */
  blur?: { from: number; to: number; exposureMs: number }[];
  /** Every Nth frame is delivered twice with the same timestamp, and every Mth frame is a stalled image with a new timestamp. */
  repeat?: { sameTimestampEvery: number; stalledEvery: number };
  /** Tracker settings the app would set for this place (e.g. outdoor mode); bench overrides still win. */
  tracker?: Partial<TrackerConfig>;
  /** What a correct tracker must do (checked by tests and shown in the report). */
  expect: {
    initializes: boolean;
    /** Must keep a pose for at least this many seconds after the marker leaves the view. */
    minTrackedAfterExitS?: number;
    /** Must re-acquire the marker at the end with an accepted correction. */
    reacquires?: boolean;
    /** Must report a marker conflict at some point. */
    conflict?: boolean;
    /** Must close a loop without the marker (an accepted loop that reduces the true error). */
    closesLoop?: boolean;
    /** Must recover after losing tracking. */
    recovers?: boolean;
    /** Regression guard on the max position error, metres (default 0.25). Not an accuracy target. */
    maxAteM?: number;
  };
}

const wp = (t: number, eye: Vec3, target: Vec3, roll = 0): Waypoint => ({ t, eye, target, roll });

/** Shared opening: marker in view, sideways arc to build a metric map. */
const opening = (): Waypoint[] => [wp(0, [-0.35, H, 1.2], O), wp(1.5, [0, H, 1.25], O), wp(3, [0.35, H, 1.2], O)];

/** About 1 m walk away from the marker, ~10 s without the marker, then back to it. */
function walk1m(): Waypoint[] {
  return [
    ...opening(),
    wp(4.5, [0.45, H, 1.0], [0.9, 0.3, -1.5]),
    wp(6.5, [0.9, H, 0.55], [1.5, 0.35, -2.5]),
    wp(8.5, [1.2, H, 0.3], [2.4, 0.5, -2.2]),
    wp(11, [1.35, H, 0.15], [1.0, 0.5, -3.0]),
    wp(13.5, [1.15, H, 0.35], [1.8, 0.4, -2.6]),
    wp(15, [0.8, H, 0.8], [0.6, 0.1, -1.0]),
    wp(16.5, [0.5, H, 1.15], [0.1, 0, 0]),
    wp(18, [0.2, H, 1.25], O),
  ];
}

/** About 3 m walk, ~30 s without the marker. */
function walk3m(): Waypoint[] {
  return [
    ...opening(),
    wp(4.5, [0.45, H, 1.0], [0.9, 0.3, -1.5]),
    wp(8, [1.0, H, 0.2], [1.6, 0.4, -2.8]),
    wp(12, [1.6, H, -0.7], [2.0, 0.6, -3.5]),
    wp(16, [1.9, H, -1.6], [0.5, 0.6, -3.8]),
    wp(20, [1.4, H, -2.1], [-1.5, 0.6, -3.5]),
    wp(24, [0.6, H, -1.9], [-2.5, 0.5, -2.0]),
    wp(28, [0.0, H, -1.2], [-2.5, 0.5, -0.5]),
    wp(31, [0.0, H, -0.5], [-1.5, 0.4, 1.5]),
    wp(33, [0.2, H, 0.4], [1.2, 0.3, -1.5]),
    wp(35, [0.4, H, 1.0], [0.6, 0.1, -1.0]),
    wp(36.5, [0.35, H, 1.2], [0.05, 0, 0]),
    wp(38, [0.1, H, 1.25], O),
  ];
}

/**
 * walk-3m, then what the scan hint (src/scan-coverage.ts) asks for: walk to the
 * left wall and look across the room at the right and back walls (far views),
 * then back to the marker. Used to test relocalisation from the other wall.
 */
function roomScan(): Waypoint[] {
  return [
    ...walk3m().filter((w) => w.t <= 28),
    wp(33, [-1.0, H, -1.6], [-1.0, 0.5, -4.0]),
    wp(38, [-1.8, H, -1.4], [1.5, 0.6, -3.5]),
    wp(43, [-1.9, H, -1.0], [2.5, 0.6, -2.5]),
    wp(48, [-1.8, H, -0.2], [2.5, 0.6, -1.0]),
    wp(53, [-1.0, H, 0.5], [1.5, 0.3, -1.0]),
    wp(57, [-0.3, H, 1.0], [0.6, 0.1, -1.0]),
    wp(59, [-0.1, H, 1.2], [0.05, 0, 0]),
    wp(61, [0.1, H, 1.25], O),
  ];
}

/** Standing still and turning: no parallax for new points. */
function rotation(): Waypoint[] {
  const e: Vec3 = [0.35, H, 1.2];
  const yawTarget = (deg: number, y = 0.4): Vec3 => {
    const a = (deg * Math.PI) / 180;
    return [e[0] + 3 * Math.sin(a), y, e[2] - 3 * Math.cos(a)];
  };
  return [...opening(), wp(4.5, e, yawTarget(0, 0.2)), wp(7, e, yawTarget(60)), wp(9.5, e, yawTarget(-50, 0.8)), wp(12, e, yawTarget(30)), wp(14, e, [0.1, 0, 0]), wp(15.5, e, O)];
}

/** A fast whip (≈ 200°/s) in the middle of the walk. */
function whip(): Waypoint[] {
  const w = walk1m();
  return [...w.slice(0, 6), wp(9.0, [1.25, H, 0.25], [3.0, 0.5, 0.5]), wp(9.6, [1.25, H, 0.25], [2.4, 0.5, -2.2]), ...w.slice(6)];
}

/**
 * A loop around the room without the marker: the camera circles a point
 * 1.6 m behind the marker looking across the circle at the far walls, comes
 * back to where the excursion started, looks at the same wall again (a place
 * seen before: loop-closure opportunity), and only then returns to the marker.
 */
function roomLoop(): Waypoint[] {
  const c: [number, number] = [0.35, -0.4];
  const r = 1.6;
  const at = (deg: number, y = H): { eye: Vec3; target: Vec3 } => {
    const a = (deg * Math.PI) / 180;
    const ex = c[0] + r * Math.sin(a);
    const ez = c[1] + r * Math.cos(a);
    return { eye: [ex, y, ez], target: [c[0] - 2.6 * Math.sin(a), 1.1, c[1] - 2.6 * Math.cos(a)] };
  };
  // Lead-in: step forward and raise the view gradually so the map grows before the marker leaves.
  const ws: Waypoint[] = [...opening(), wp(4.5, [0.55, H, 1.05], [0.6, 0.1, -0.9]), wp(6, [0.6, H, 0.95], [0.5, 0.6, -2.6])];
  const t0 = 7.5;
  const step = 1.8;
  for (let k = 0; k <= 12; k++) {
    const p = at(k * 30 + 10);
    ws.push(wp(t0 + k * step, p.eye, p.target));
  }
  const back = at(370);
  const tEnd = t0 + 12 * step;
  ws.push(wp(tEnd + 2, back.eye, back.target)); // dwell on the place seen at the start
  ws.push(wp(tEnd + 3.5, [0.35, H, 1.2], [0.15, 0.2, -0.6]));
  ws.push(wp(tEnd + 5, [0.25, H, 1.25], O));
  ws.push(wp(tEnd + 6.5, [0.1, H, 1.25], O));
  return ws;
}

/** A long room (8 × 13 m): walk ~7 m away along one side, turn round, come back along the other side. */
function largeArea(): Waypoint[] {
  return [
    ...opening(),
    wp(4.5, [0.5, H, 0.9], [1.0, 0.5, -2.0]),
    wp(8, [1.0, H, -0.6], [1.6, 0.7, -5.0]),
    wp(12, [1.4, H, -2.4], [1.2, 0.8, -7.5]),
    wp(16, [1.5, H, -4.2], [0.6, 0.9, -9.5]),
    wp(20, [1.4, H, -6.0], [-1.5, 0.9, -9.8]),
    wp(23, [0.8, H, -6.8], [-3.8, 0.9, -7.5]),
    wp(26, [-0.2, H, -6.6], [-3.5, 0.9, -3.5]),
    wp(29, [-0.9, H, -5.6], [-1.5, 0.8, 0.0]),
    wp(33, [-1.2, H, -3.8], [-0.8, 0.7, 2.6]),
    wp(37, [-1.1, H, -1.9], [0.3, 0.6, 2.9]),
    wp(40, [-0.6, H, -0.4], [0.8, 0.5, 2.8]),
    wp(42.5, [-0.2, H, 0.6], [0.6, 0.3, 2.5]),
    wp(45, [0.2, H, 1.1], [0.4, 0.2, 1.0]),
    wp(47, [0.25, H, 1.25], [0.05, 0, 0]),
    wp(48.5, [0.1, H, 1.25], O),
  ];
}

/** Two fast turns (~175°/s, no blur) while away from the marker: the constant-velocity model misses their onset. */
function fastTurn(): Waypoint[] {
  const w = walk1m();
  const e: Vec3 = [1.2, H, 0.3];
  return [...w.slice(0, 5), wp(8.5, e, [2.4, 0.5, -2.2]), wp(8.9, e, [3.0, 0.6, 1.2]), wp(9.3, e, [2.4, 0.5, -2.2]), wp(10.3, e, [2.4, 0.5, -2.2]), wp(10.7, e, [-0.6, 0.5, -3.0]), wp(11.1, e, [2.4, 0.5, -2.2]), ...w.slice(7)];
}

/**
 * Look at the right wall, walk across, then look at the left wall, which has
 * the SAME texture, from the mirrored position: descriptors match the old
 * landmarks perfectly, but the pose they imply is ~1 m and 180° away.
 */
function twinWalls(): Waypoint[] {
  return [
    ...opening(),
    wp(4.5, [0.55, H, 1.05], [0.7, 0.1, -0.7]),
    wp(6, [0.7, H, 0.9], [1.5, 0.4, -1.3]),
    wp(8, [0.8, H, 0.6], [3.0, 0.8, -1.0]),
    wp(10.5, [0.8, H, -0.2], [3.0, 1.0, -1.4]),
    wp(13, [0.6, H, -0.8], [2.2, 1.0, -4.0]),
    wp(15.5, [0.0, H, -1.0], [-0.2, 1.0, -4.0]),
    wp(18, [-0.6, H, -0.8], [-2.2, 1.0, -4.0]),
    wp(20.5, [-0.8, H, -0.2], [-3.0, 1.0, -1.4]),
    wp(23, [-0.8, H, 0.6], [-3.0, 0.8, -1.0]),
    wp(25, [-0.7, H, 0.9], [-1.5, 0.4, -1.3]),
    wp(26.5, [-0.55, H, 1.05], [-0.7, 0.1, -0.7]),
    wp(28, [-0.35, H, 1.2], [-0.05, 0, 0]),
    wp(29.5, [-0.2, H, 1.25], O),
  ];
}

/**
 * Outdoors: walk ~14 m down a street (about 0.8 m/s) looking ahead and at the
 * facades, turn round and walk back to the marker on the paving. Much of the
 * view is sky (no features) and most points are 4–40 m away.
 */
function streetWalk(): Waypoint[] {
  return [
    ...opening(),
    wp(4.5, [0.5, H, 0.8], [1.2, 0.6, -3.0]),
    wp(8, [0.7, H, -1.8], [2.0, 1.6, -12.0]),
    wp(12, [0.6, H, -5.0], [5.0, 2.5, -12.0]),
    wp(16, [0.4, H, -8.5], [0.5, 2.0, -30.0]),
    wp(20, [0.2, H, -12.0], [-5.0, 2.5, -18.0]),
    wp(23, [0.0, H, -13.5], [-5.0, 2.0, -10.0]),
    wp(26, [-0.3, H, -12.8], [-1.0, 1.0, 0.0]),
    wp(30, [-0.4, H, -9.0], [-5.0, 2.0, -3.0]),
    wp(34, [-0.3, H, -5.5], [0.5, 1.0, 4.0]),
    wp(38, [-0.1, H, -2.0], [1.5, 0.8, 5.0]),
    wp(41, [0.1, H, 0.2], [0.6, 0.3, 2.0]),
    wp(43, [0.2, H, 1.1], [0.3, 0.1, 0.6]),
    wp(45, [0.25, H, 1.25], [0.05, 0, 0]),
    wp(46.5, [0.1, H, 1.25], O),
  ];
}

/** The street walk on an uphill street: eye and target follow the ground. */
const UPHILL = { slopeDeg: 6, slopeFromZ: -2 };
function uphillWalk(): Waypoint[] {
  const lift = (p: Vec3): Vec3 => [p[0], p[1] + streetGround(UPHILL, p[2]), p[2]];
  return streetWalk().map((w) => ({ ...w, eye: lift(w.eye), target: lift(w.target) }));
}

const baseScene = (quads: Quad[] = []): Scene => ({ quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...room({ seed: 3 }), ...quads], background: 128 });

export function scenarios(): Scenario[] {
  return [
    {
      name: 'walk-1m',
      description: '~1 m walk, ~10 s without the marker, return to the marker',
      scene: baseScene(),
      traj: new Trajectory(walk1m()),
      expect: { initializes: true, minTrackedAfterExitS: 8, reacquires: true },
    },
    {
      name: 'walk-3m',
      description: '~3 m loop, ~30 s without the marker, return to the marker',
      scene: baseScene(),
      traj: new Trajectory(walk3m()),
      expect: { initializes: true, minTrackedAfterExitS: 20, reacquires: true, maxAteM: 0.5 },
    },
    {
      name: 'pure-rotation',
      description: 'standing and turning ±60°: tracking on the existing map, no new depth',
      scene: baseScene(),
      traj: new Trajectory(rotation()),
      expect: { initializes: true },
    },
    {
      name: 'floor-only',
      description: 'only the floor is textured (planar scene)',
      scene: { quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...room({ seed: 4, texture: 'floor-only' })], background: 128 },
      traj: new Trajectory(walk1m()),
      expect: { initializes: true, reacquires: true },
    },
    {
      name: 'low-texture',
      description: 'NEGATIVE: blank walls and floor; must not fabricate a pose once the marker is gone',
      scene: { quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...room({ texture: 'flat' })], background: 128 },
      traj: new Trajectory(walk1m()),
      expect: { initializes: true },
    },
    {
      name: 'motion-blur',
      description: 'fast whip with 40 ms exposure blur; loss and recovery',
      scene: baseScene(),
      traj: new Trajectory(whip()),
      blur: [{ from: 8.9, to: 9.7, exposureMs: 40 }],
      expect: { initializes: true, recovers: true },
    },
    {
      name: 'dynamic-object',
      description: 'a textured box moves through the view',
      scene: baseScene(movingBox([0.6, 0, -1.2], [0.45, 0.45, 0.45], 77, (t) => [Math.max(-1.5, Math.min(2.5, -1.5 + 0.6 * (t - 5))), 0, 0])),
      traj: new Trajectory(walk1m()),
      expect: { initializes: true, minTrackedAfterExitS: 8, reacquires: true },
    },
    {
      name: 'interruption',
      description: 'no frames for 1.5 s while the phone moves (sensor interruption), then resume',
      scene: baseScene(),
      traj: new Trajectory(walk1m()),
      gaps: [[8.0, 9.5]],
      expect: { initializes: true, recovers: true },
    },
    {
      name: 'repeated-frames',
      description: 'duplicate timestamps and stalled images',
      scene: baseScene(),
      traj: new Trajectory(walk1m()),
      repeat: { sameTimestampEvery: 7, stalledEvery: 11 },
      expect: { initializes: true, minTrackedAfterExitS: 8, reacquires: true },
    },
    {
      name: 'room-loop',
      description: '~8 m loop around the room without the marker, back to a place seen before, then the marker',
      group: 'extended',
      scene: baseScene(),
      traj: new Trajectory(roomLoop()),
      expect: { initializes: true, minTrackedAfterExitS: 20, reacquires: true, closesLoop: true, maxAteM: 0.6 },
    },
    {
      name: 'room-scan',
      description: 'walk-3m plus the scan hint: looks across the room from the left wall (far views), ~45 s without the marker',
      group: 'extended',
      scene: baseScene(),
      traj: new Trajectory(roomScan()),
      expect: { initializes: true, minTrackedAfterExitS: 30, reacquires: true, maxAteM: 0.5 },
    },
    {
      name: 'large-area',
      description: 'long room 8 × 13 m: ~7 m away from the marker and back along the other side (~16 m without the marker)',
      group: 'extended',
      scene: { quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...room({ seed: 5, halfX: 4, zMin: -10, zMax: 3 })], background: 128 },
      traj: new Trajectory(largeArea()),
      expect: { initializes: true, minTrackedAfterExitS: 10, maxAteM: 1.5 },
    },
    {
      name: 'street',
      description: 'outdoors: ~14 m down a street and back (~40 s without the marker), sky in view, points 4–40 m away',
      group: 'extended',
      scene: { quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...street()], background: 205 },
      traj: new Trajectory(streetWalk()),
      tracker: { outdoor: true },
      expect: { initializes: true, minTrackedAfterExitS: 20, reacquires: true, maxAteM: 1.5 },
    },
    {
      name: 'street-gait',
      description: 'the street walk with a hand-held phone: ±2.5 cm bob at 1.9 Hz and ±2 cm sway (≈ 3.5 m/s² at each step)',
      group: 'extended',
      scene: { quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...street()], background: 205 },
      traj: new GaitTrajectory(streetWalk()),
      tracker: { outdoor: true },
      expect: { initializes: true, minTrackedAfterExitS: 20, reacquires: true, maxAteM: 1.5 },
    },
    {
      name: 'street-uphill',
      description: 'the street walk on a street rising 6° (≈ 1.2 m at the far end) after the first 2 m',
      group: 'extended',
      scene: { quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...street(UPHILL)], background: 205 },
      traj: new Trajectory(uphillWalk()),
      tracker: { outdoor: true },
      expect: { initializes: true, minTrackedAfterExitS: 20, reacquires: true, maxAteM: 1.5 },
    },
    {
      name: 'fast-turn',
      description: 'two fast turns ~175°/s (sharp images) away from the marker',
      group: 'extended',
      scene: baseScene(),
      traj: new Trajectory(fastTurn()),
      expect: { initializes: true, recovers: true },
    },
    {
      name: 'occlusion',
      description: 'lens covered for 1.2 s while walking (frames keep coming, black), then uncovered',
      group: 'extended',
      scene: baseScene(),
      traj: new Trajectory(walk1m()),
      cover: [[8.6, 9.8]],
      expect: { initializes: true, recovers: true },
    },
    {
      name: 'twin-walls',
      description: 'NEGATIVE for loop closure: two walls with the same texture; a false loop must not be accepted',
      group: 'extended',
      scene: { quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...room({ seed: 3, twinWalls: true })], background: 128 },
      traj: new Trajectory(twinWalls()),
      expect: { initializes: true, minTrackedAfterExitS: 10, reacquires: true, maxAteM: 0.5 },
    },
    {
      name: 'dark-room',
      description: 'walk-1m in 30 % of the light (mean brightness ~38 of 255), same sensor noise',
      group: 'extended',
      scene: dimScene(baseScene(), 0.3),
      traj: new Trajectory(walk1m()),
      expect: { initializes: true, minTrackedAfterExitS: 8, reacquires: true },
    },
    {
      name: 'dark-low-texture',
      description: 'NEGATIVE: blank walls and floor in 30 % of the light; noise must not become a map',
      group: 'extended',
      scene: dimScene({ quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...room({ texture: 'flat' })], background: 128 }, 0.3),
      traj: new Trajectory(walk1m()),
      expect: { initializes: true },
    },
    {
      name: 'wrong-marker',
      description: 'NEGATIVE: only a marker with another id is printed; must never initialise',
      scene: { quads: [floorMarker(MARKER_ID + 1, MARKER_SIZE_M), ...room({ seed: 3 })], background: 128 },
      traj: new Trajectory(walk1m().slice(0, 5)),
      expect: { initializes: false },
    },
    {
      name: 'moved-marker',
      description: 'NEGATIVE: a second copy of the same marker id lies 1.5 m away; must be reported as a conflict, not snapped to',
      scene: baseScene([floorMarker(MARKER_ID, MARKER_SIZE_M, 1.4, -1.2, 0.4)]),
      traj: new Trajectory(walk1m()),
      expect: { initializes: true, conflict: true },
    },
  ];
}

export function scenario(name: string): Scenario {
  const s = scenarios().find((x) => x.name === name);
  if (!s) throw new RangeError(`unknown scenario ${name}`);
  return s;
}
