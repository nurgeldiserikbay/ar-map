/**
 * The adapter against a real Babylon.js scene (NullEngine, default left-handed
 * scene, the version virtual-world uses): content authored in place
 * coordinates under the bound root lands where the ar-map room pose puts it.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { bindContentRoot, MarkerSpatialSession, placeFromRoom, qRotate, vecToEngine, type Quat, type Vec3 } from '../src/index.ts';

// Babylon matrices are Float32Array: 1e-6 (spatial-frames-v1: float32 adapters use their own tolerance).
const F32 = 6;

function scene() {
  const engine = new NullEngine();
  const s = new Scene(engine);
  expect(s.useRightHandedSystem).toBe(false);
  return s;
}

describe('Babylon.js scene', () => {
  it('places a child authored in place coordinates at the RH room pose (via S)', () => {
    const s = scene();
    const root = new TransformNode('root', s);
    root.rotationQuaternion = Quaternion.Identity();
    const item = new TransformNode('item', s);
    item.parent = root;
    const roomPoint: Vec3 = [0.4, 1.1, -0.7]; // RH room coordinates
    item.position = Vector3.FromArray(vecToEngine(roomPoint));

    const queue: Array<() => void> = [];
    const session = new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', worldTracking: true, schedule: (f) => queue.push(f) });
    bindContentRoot(session, root);
    expect(root.isEnabled()).toBe(false);

    const yaw = 0.83;
    const q: Quat = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
    const t: Vec3 = [1.5, 0.02, -2.25];
    session.push({ captureMonotonicMs: 1, world: 'tracking', fix: { kind: 'ok', sessionFromRoom: { t, q }, consistency: 'unverified' } });
    while (queue.length) queue.shift()!();
    expect(root.isEnabled()).toBe(true);

    root.computeWorldMatrix(true);
    const world = item.computeWorldMatrix(true).getTranslation();
    const rh = qRotate(q, roomPoint).map((x, k) => x + t[k]!) as Vec3;
    const want = vecToEngine(rh);
    expect(world.x).toBeCloseTo(want[0], F32);
    expect(world.y).toBeCloseTo(want[1], F32);
    expect(world.z).toBeCloseTo(want[2], F32);

    // the PetFriend/virtual-world place frame agrees with the scene graph
    const f = placeFromRoom({ t, q });
    const viaPlace = f.toSession(vecToEngine(roomPoint));
    expect(viaPlace[0]).toBeCloseTo(world.x, F32);
    expect(viaPlace[2]).toBeCloseTo(world.z, F32);
    // and Babylon's own yaw rotation matches the place-frame yaw convention
    const fwd = Vector3.TransformNormal(new Vector3(0, 0, 1), root.computeWorldMatrix(true));
    expect(Math.atan2(fwd.x, fwd.z)).toBeCloseTo(f.yaw, F32);

    // world tracking lost → root hidden
    session.push({ captureMonotonicMs: 2, world: 'lost', fix: { kind: 'none' } });
    while (queue.length) queue.shift()!();
    expect(root.isEnabled()).toBe(false);
    s.dispose();
  });

  it('refuses a root without rotationQuaternion instead of silently ignoring rotation', () => {
    const s = scene();
    const root = new TransformNode('root', s);
    const queue: Array<() => void> = [];
    const session = new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', worldTracking: true, schedule: (f) => queue.push(f) });
    bindContentRoot(session, root);
    session.push({ captureMonotonicMs: 1, world: 'tracking', fix: { kind: 'ok', sessionFromRoom: { t: [0, 0, 0], q: [0, 0, 0, 1] }, consistency: 'unverified' } });
    expect(() => queue.shift()!()).toThrow(/rotationQuaternion/);
    s.dispose();
  });
});
