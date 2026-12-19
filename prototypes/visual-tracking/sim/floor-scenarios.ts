/**
 * SYNTHETIC scenarios for the markerless start (issue #318): no marker anywhere. The phone
 * looks at the floor, the player sweeps it side to side (the game's hint), then walks a
 * circle of radius 1.5 m around the spot where a thing was placed, looking at it.
 * World frame: floor y = 0, the placed spot at P. The tracker's map frame differs from the
 * world frame (it starts under the camera with the camera's heading); bench/floor-run.ts
 * compares through the floor, not through frames.
 */
import { floorMarker, room, type Scene } from './scene.ts';
import { MARKER_ID } from './scenarios.ts';
import { Trajectory, type Waypoint } from './trajectory.ts';
import type { TrackerConfig } from '../src/tracker.ts';
import type { Vec3 } from '../src/geometry.ts';

export interface FloorScenario {
  name: string;
  description: string;
  scene: Scene;
  traj: Trajectory;
  tracker?: Partial<TrackerConfig>;
  /** Phone height above the floor, m (the start assumes floorStartHeightM). */
  heightM: number;
  /** Must become ready (false: a floor the tracker must refuse). */
  ready: boolean;
}

const wp = (t: number, eye: Vec3, target: Vec3): Waypoint => ({ t, eye, target, roll: 0 });
export const SPOT: Vec3 = [0, 0, 0.3];

/** Hold 1 s, sweep ±`amp` m sideways for ~4 s, walk a circle of radius 1.5 m around SPOT (20 s), hold. */
function sweepAndCircle(h: number, amp = 0.3, period = 1.6, circleS = 20): Waypoint[] {
  const r = 1.5;
  const z = SPOT[2] + r;
  const out: Waypoint[] = [wp(0, [0, h, z], SPOT), wp(1, [0, h, z], SPOT)];
  let t = 1;
  const half = period / 2;
  for (const x of [-amp, amp, -amp, amp, 0]) {
    t += x === 0 ? half / 2 : half;
    out.push(wp(t, [x, h, z], [x, 0, SPOT[2]]));
  }
  t += 0.6;
  out.push(wp(t, [0, h, z], SPOT));
  const t0 = t;
  for (let k = 1; k <= 12; k++) {
    const a = (k / 12) * 2 * Math.PI;
    out.push(wp(t0 + (k / 12) * circleS, [SPOT[0] + r * Math.sin(a), h, SPOT[2] + r * Math.cos(a)], SPOT));
  }
  out.push(wp(t0 + circleS + 1, [0, h, z], SPOT));
  return out;
}

export function floorScenarios(): FloorScenario[] {
  const textured = (seed: number): Scene => ({ quads: room({ seed, texture: 'floor-only' }), background: 128 });
  return [
    { name: 'floor-1.3m', description: 'patterned floor, phone at 1.3 m, sweep ±0.3 m, circle r 1.5 m', scene: textured(3), traj: new Trajectory(sweepAndCircle(1.3)), heightM: 1.3, ready: true },
    { name: 'floor-1.0m', description: 'as floor-1.3m, phone lower (1.0 m: the assumed height is 25 % off)', scene: textured(4), traj: new Trajectory(sweepAndCircle(1.0)), heightM: 1.0, ready: true },
    { name: 'floor-1.5m-room', description: 'textured room (walls in view at times), phone at 1.5 m', scene: { quads: room({ seed: 5 }), background: 128 }, traj: new Trajectory(sweepAndCircle(1.5)), heightM: 1.5, ready: true },
    { name: 'floor-small-sweep', description: 'timid sweep ±0.12 m: slower to become ready', scene: textured(6), traj: new Trajectory(sweepAndCircle(1.3, 0.12, 1.6)), heightM: 1.3, ready: true },
    {
      name: 'floor-marker-check',
      description: 'marker lying at the spot, start from the floor anyway (scale from the IMU), the marker only checks scale and position',
      scene: { quads: [floorMarker(MARKER_ID, 0.3, SPOT[0], SPOT[2]), ...room({ seed: 3, texture: 'floor-only' })], background: 128 },
      traj: new Trajectory(sweepAndCircle(1.3)),
      tracker: { floorOnly: true, floorMarkerScale: false, markerId: MARKER_ID, markerSizeM: 0.3 },
      heightM: 1.3,
      ready: true,
    },
    {
      name: 'floor-marker-scale',
      description: 'as floor-marker-check, but the marker gives the scale as soon as it is seen well',
      scene: { quads: [floorMarker(MARKER_ID, 0.3, SPOT[0], SPOT[2]), ...room({ seed: 3, texture: 'floor-only' })], background: 128 },
      traj: new Trajectory(sweepAndCircle(1.3)),
      tracker: { floorOnly: true, markerId: MARKER_ID, markerSizeM: 0.3 },
      heightM: 1.3,
      ready: true,
    },
    { name: 'floor-plain', description: 'NEGATIVE: plain floor and walls; must stay not ready', scene: { quads: room({ seed: 3, texture: 'flat' }), background: 128 }, traj: new Trajectory(sweepAndCircle(1.3)), heightM: 1.3, ready: false },
  ];
}
