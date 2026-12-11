/**
 * End-to-end without a camera: marker-core bindings + relocalize() (the real
 * prototype code) feed the session, and the game gets the room's place frame.
 * RelocOutcome is passed as is: RoomFix is its structural subset.
 */
import { describe, expect, it } from 'vitest';
import { bindMarker, relocalize, type MarkerBinding, type MarkerObservation } from '../../../prototypes/marker-core/src/bindings.ts';
import { compose, qFromYaw, type Pose } from '../../../prototypes/marker-core/src/math.ts';
import { MarkerSpatialSession, placeFromMarker, placeFromRoom, type PoseEstimate } from '../src/index.ts';

const NOW = '2026-12-11T00:00:00Z';

function room(): MarkerBinding[] {
  let bs: MarkerBinding[] = [];
  bs = bindMarker(bs, { markerId: 3, sizeM: 0.15, surface: 'floor', roomFromMarker: { t: [0, 0, 0], q: qFromYaw(0) } }, NOW).bindings;
  bs = bindMarker(bs, { markerId: 7, sizeM: 0.15, surface: 'wall', roomFromMarker: { t: [2, 1.2, -1], q: qFromYaw(Math.PI / 2) } }, NOW).bindings;
  return bs;
}

describe('marker-core → session → place frame', () => {
  it('two agreeing markers give a consistent estimate whose place frame matches the truth', async () => {
    const bs = room();
    const truth: Pose = { t: [0.7, 0, -1.9], q: qFromYaw(0.4) };
    const obs: MarkerObservation[] = bs.map((b) => ({ markerId: b.markerId, sizeM: b.sizeM, sessionFromMarker: compose(truth, b.roomFromMarker) }));
    const out = relocalize(bs, obs);
    expect(out.kind).toBe('ok');

    const s = new MarkerSpatialSession({ mapId: 'room', mapRevision: '1', worldTracking: true });
    const got = new Promise<PoseEstimate>((r) => s.subscribePose(r));
    s.push({ captureMonotonicMs: 1, world: 'tracking', fix: out });
    const p = await got;
    expect(p.consistency).toBe('consistent');
    const f = placeFromRoom(p.pose);
    const want = placeFromRoom(truth);
    expect(Math.hypot(f.origin[0] - want.origin[0], f.origin[1] - want.origin[1], f.origin[2] - want.origin[2])).toBeLessThan(1e-9);
    expect(Math.abs(f.yawToPlace(want.yaw))).toBeLessThan(1e-9);

    // the room's floor marker #3 bound at the room origin with yaw 0 is the same place as the room itself:
    const m3 = placeFromMarker(compose(truth, bs[0]!.roomFromMarker), 'floor');
    expect(Math.abs(m3.yawToPlace(f.yaw))).toBeLessThan(1e-9);
    await s.stop();
  });

  it('a single marker is unverified; disagreeing markers are a conflict and give no pose', async () => {
    const bs = room();
    const truth: Pose = { t: [0, 0, 0], q: qFromYaw(0) };
    const one = relocalize(bs, [{ markerId: 3, sizeM: 0.15, sessionFromMarker: compose(truth, bs[0]!.roomFromMarker) }]);
    expect(one.kind === 'ok' && one.consistency).toBe('unverified');

    const moved: Pose = { t: [0.5, 0, 0], q: qFromYaw(0) };
    const bad = relocalize(bs, [
      { markerId: 3, sizeM: 0.15, sessionFromMarker: compose(truth, bs[0]!.roomFromMarker) },
      { markerId: 7, sizeM: 0.15, sessionFromMarker: compose(moved, bs[1]!.roomFromMarker) },
    ]);
    expect(bad.kind).toBe('conflict');
    const s = new MarkerSpatialSession({ mapId: 'room', mapRevision: '1', worldTracking: false });
    const poses: PoseEstimate[] = [];
    s.subscribePose((p) => poses.push(p));
    s.push({ captureMonotonicMs: 1, world: 'none', fix: bad });
    await Promise.resolve();
    expect(poses).toHaveLength(0);
    await s.stop();
  });
});
