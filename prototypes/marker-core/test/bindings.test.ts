import { describe, expect, it } from 'vitest';
import { MarkerDriftMonitor, activeBindings, bindMarker, relocalize, setStatus, type MarkerBinding, type MarkerObservation } from '../src/bindings.ts';
import { compose, norm, qFromYaw, sub, type Pose } from '../src/math.ts';

const T = '2026-12-11T10:00:00Z';
const flat = (x: number, z: number, yaw: number): Pose => ({ t: [x, 0, z], q: qFromYaw(yaw) });

/** Room with markers A(1), B(2), C(3) on the floor. */
function room(): MarkerBinding[] {
  let bs: MarkerBinding[] = [];
  for (const [id, x, z, yaw] of [
    [1, 0, 0, 0],
    [2, 2, 0, 0.5],
    [3, 0, -3, -1],
  ] as const) {
    bs = bindMarker(bs, { markerId: id, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(x, z, yaw) }, T).bindings;
  }
  return bs;
}

const sessionFromRoom = flat(0.4, -0.2, 0.3);
function observe(b: MarkerBinding, moved?: Pose): MarkerObservation {
  return { markerId: b.markerId, sizeM: b.sizeM, sessionFromMarker: compose(sessionFromRoom, moved ?? b.roomFromMarker) };
}

describe('bindMarker', () => {
  it('versions re-bindings and retires the previous version', () => {
    let bs = room();
    bs = bindMarker(bs, { markerId: 2, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(2.3, 0, 0.5) }, T).bindings;
    const two = bs.filter((b) => b.markerId === 2);
    expect(two.map((b) => [b.version, b.status])).toEqual([
      [1, 'retired'],
      [2, 'active'],
    ]);
    expect(activeBindings(bs)).toHaveLength(3);
  });
  it('rejects nonsense input', () => {
    expect(() => bindMarker([], { markerId: -1, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(0, 0, 0) }, T)).toThrow();
    expect(() => bindMarker([], { markerId: 1, sizeM: 5, surface: 'floor', roomFromMarker: flat(0, 0, 0) }, T)).toThrow();
  });
});

describe('relocalize', () => {
  it('single marker → ok but unverified', () => {
    const bs = room();
    const r = relocalize(bs, [observe(bs[0]!)]);
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') {
      expect(r.verified).toBe(false);
      expect(norm(sub(r.sessionFromRoom.t, sessionFromRoom.t))).toBeLessThan(1e-9);
    }
  });

  it('a moved marker is outvoted and reported, the room does not move', () => {
    const bs = room();
    const movedB = flat(2.4, 0.3, 0.5); // B pushed 50 cm
    const r = relocalize(bs, [observe(bs[0]!), observe(bs[1]!, movedB), observe(bs[2]!)]);
    expect(r.kind).toBe('ok');
    if (r.kind !== 'ok') return;
    expect(r.verified).toBe(true);
    expect(norm(sub(r.sessionFromRoom.t, sessionFromRoom.t))).toBeLessThan(1e-9);
    expect(r.outliers.map((o) => o.markerId)).toEqual([2]);
    expect(r.outliers[0]!.posM).toBeGreaterThan(0.4);
  });

  it('two markers that disagree → conflict, no frame', () => {
    const bs = room();
    const r = relocalize(bs, [observe(bs[0]!), observe(bs[1]!, flat(2, 0, 0.6))]); // B rotated ~6°
    expect(r.kind).toBe('conflict');
  });

  it('a suspect marker alone cannot relocalize', () => {
    const bs = setStatus(room(), 1, 1, 'suspect');
    expect(relocalize(bs, [observe(bs[0]!)]).kind).toBe('conflict');
  });

  it('ignores retired versions and flags size mismatches', () => {
    let bs = room();
    bs = bindMarker(bs, { markerId: 1, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(0.5, 0, 0) }, T).bindings;
    const r = relocalize(bs, [{ ...observe(bs[3]!) }, { ...observe(bs[2]!), sizeM: 0.2 }]);
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') {
      expect(r.used).toEqual([{ markerId: 1, version: 2 }]);
      expect(r.sizeMismatch).toEqual([{ markerId: 3, version: 1 }]);
    }
  });
});

describe('MarkerDriftMonitor', () => {
  it('detects a marker moved during the session after N consistent disagreements', () => {
    const bs = room();
    const m = new MarkerDriftMonitor(undefined, 5);
    for (let i = 0; i < 5; i++) expect(m.push(bs[1]!, sessionFromRoom, observe(bs[1]!)).state).toBe(i < 4 ? 'pending' : 'consistent');
    const moved = flat(2.1, 0.05, 0.5);
    let s = '';
    for (let i = 0; i < 5; i++) s = m.push(bs[1]!, sessionFromRoom, observe(bs[1]!, moved)).state;
    expect(s).toBe('moved');
  });
});
