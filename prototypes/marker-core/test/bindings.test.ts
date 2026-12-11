import { describe, expect, it } from 'vitest';
import { DEFAULT_DICTIONARY, MarkerDriftMonitor, activeBindings, bindMarker, bindingsConsistent, maximalCliques, newInstanceId, parseBinding, relocalize, setStatus, type MarkerBinding, type MarkerObservation } from '../src/bindings.ts';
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

describe('binding identity (spatial-frames-v1: dictionary + physical instance)', () => {
  const isPose = (p: unknown): p is Pose => typeof p === 'object' && p !== null;
  it('a first binding gets the default dictionary and a random instance id', () => {
    const bs = room();
    expect(bs.every((b) => b.dictionary === DEFAULT_DICTIONARY)).toBe(true);
    expect(bs.every((b) => /^mi-[0-9a-f]{16}$/.test(b.instanceId))).toBe(true);
    expect(new Set(bs.map((b) => b.instanceId)).size).toBe(3);
    expect(bindingsConsistent(bs)).toBe(true);
  });
  it('re-binding the same sheet keeps its instance; a new print gets a new one', () => {
    let bs = room();
    const first = bs[1]!.instanceId;
    bs = bindMarker(bs, { markerId: 2, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(2.3, 0, 0.5) }, T).bindings;
    expect(bs.filter((b) => b.markerId === 2).map((b) => b.instanceId)).toEqual([first, first]);
    const fresh = newInstanceId();
    bs = bindMarker(bs, { markerId: 2, instanceId: fresh, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(2.3, 0, 0.5) }, T).bindings;
    const two = bs.filter((b) => b.markerId === 2);
    expect(two.map((b) => [b.version, b.instanceId, b.status])).toEqual([
      [1, first, 'retired'],
      [2, first, 'retired'],
      [3, fresh, 'active'],
    ]);
    expect(bindingsConsistent(bs)).toBe(true);
  });
  it('an instance id cannot move to another printed id, and bad input is refused', () => {
    const bs = room();
    expect(() => bindMarker(bs, { markerId: 9, instanceId: bs[0]!.instanceId, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(0, 0, 0) }, T)).toThrow(/another marker/);
    expect(() => bindMarker(bs, { markerId: 9, instanceId: 'bad id!', sizeM: 0.17, surface: 'floor', roomFromMarker: flat(0, 0, 0) }, T)).toThrow();
    expect(() => bindMarker(bs, { markerId: 9, sizeM: 0.17, surface: 'floor', roomFromMarker: { t: [0, 0, 0], q: [0, 0, 0, 3] } }, T)).toThrow();
    expect(() => bindMarker(bs, { dictionary: 'DICT_4X4_50' as never, markerId: 9, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(0, 0, 0) }, T)).toThrow(/dictionary/);
    expect(bindingsConsistent([...bs, { ...bs[0]!, markerId: 9 }])).toBe(false);
  });
  it('observations of another dictionary do not match', () => {
    const bs = room();
    const o = { ...observe(bs[0]!), dictionary: 'OTHER' as never };
    expect(relocalize(bs, [o]).kind).toBe('none');
  });
  it('used bindings carry provenance: dictionary, instance and version', () => {
    const bs = room();
    const r = relocalize(bs, [observe(bs[0]!), observe(bs[1]!)]);
    expect(r.kind === 'ok' && r.used).toEqual([
      { dictionary: DEFAULT_DICTIONARY, markerId: 1, instanceId: bs[0]!.instanceId, version: 1 },
      { dictionary: DEFAULT_DICTIONARY, markerId: 2, instanceId: bs[1]!.instanceId, version: 1 },
    ]);
  });
  it('parseBinding: legacy records get a per-version instance, new records must carry both fields', () => {
    const { dictionary: _d, instanceId: _i, ...legacy } = room()[0]!;
    expect(parseBinding(legacy, isPose, { legacy: true })).toMatchObject({ dictionary: DEFAULT_DICTIONARY, instanceId: 'legacy-1-v1' });
    expect(parseBinding(legacy, isPose)).toBeNull();
    expect(parseBinding({ ...legacy, dictionary: 'DICT_4X4_50', instanceId: 'mi-1' }, isPose)).toBeNull();
    expect(parseBinding({ ...legacy, dictionary: DEFAULT_DICTIONARY, instanceId: 'mi-1' }, isPose, { legacy: true })).toBeNull();
    expect(parseBinding(room()[0]!, isPose)).not.toBeNull();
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
      expect(r.used).toMatchObject([{ markerId: 1, version: 2 }]);
      expect(r.sizeMismatch).toMatchObject([{ markerId: 3, version: 1 }]);
    }
  });
});

/** Four markers: A(1), B(2), C(3), D(4). */
function room4(): MarkerBinding[] {
  return bindMarker(room(), { markerId: 4, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(2, -3, 0.2) }, T).bindings;
}
const byId = (bs: MarkerBinding[], id: number) => bs.find((b) => b.markerId === id && b.status !== 'retired')!;
/** Observation of `b` as if the whole room sat at `shift` instead (marker moved rigidly with others). */
function observeShifted(b: MarkerBinding, dx: number): MarkerObservation {
  const moved = compose(flat(dx, 0, 0), b.roomFromMarker);
  return observe(b, moved);
}

describe('relocalize: consensus regressions (uncertainty-v1 §Marker consensus)', () => {
  it('duplicate marker ids cannot inflate the vote', () => {
    const bs = room();
    const movedB = flat(2.4, 0.3, 0.5);
    // Old behaviour: B twice agreed with itself → group of 2 → "verified" moved frame.
    const r = relocalize(bs, [observe(bs[1]!, movedB), observe(bs[1]!, movedB), observe(bs[0]!)]);
    expect(r.rejected).toMatchObject([{ markerId: 2, reason: 'duplicate-observation' }]);
    expect(r.kind).toBe('ok');
    if (r.kind !== 'ok') return;
    expect(r.consistency).toBe('unverified');
    expect(r.used).toMatchObject([{ markerId: 1, version: 1 }]);
    expect(norm(sub(r.sessionFromRoom.t, sessionFromRoom.t))).toBeLessThan(1e-9);
  });

  it('duplicate ids only → none, never verified', () => {
    const bs = room();
    const r = relocalize(bs, [observe(bs[0]!), observe(bs[0]!)]);
    expect(r.kind).toBe('none');
    expect(r.rejected).toMatchObject([{ markerId: 1, reason: 'duplicate-observation' }]);
  });

  it('two non-retired bindings of one id are ambiguous and excluded', () => {
    const bs = [...room(), { ...room()[1]!, version: 7 }];
    const r = relocalize(bs, [observe(bs[0]!), observe(bs[1]!), observe(bs[2]!)]);
    expect(r.rejected).toMatchObject([{ markerId: 2, reason: 'ambiguous-binding' }]);
    expect(r.kind === 'ok' && r.used.map((u) => u.markerId)).toEqual([1, 3]);
  });

  it('A~B, B~C but A≁C (chain) is not a group around B → tie conflict', () => {
    const bs = room();
    // A at -3 cm, B exact, C at +3 cm: neighbours within 5 cm, A–C 6 cm apart.
    const r = relocalize(bs, [observeShifted(bs[0]!, -0.03), observe(bs[1]!), observeShifted(bs[2]!, 0.03)]);
    expect(r.kind).toBe('conflict');
    if (r.kind === 'conflict') expect(r.reason).toBe('tie');
  });

  it('chain plus a fourth agreeing marker resolves to the unique largest clique', () => {
    const bs = room4();
    const r = relocalize(bs, [observeShifted(bs[0]!, -0.03), observe(bs[1]!), observeShifted(bs[2]!, 0.03), observe(byId(bs, 4))]);
    // Cliques: {A,B,D}? A–D 3 cm ok → {A,B,D} and {B,C,D}: equal size → still a tie.
    expect(r.kind).toBe('conflict');
    const r2 = relocalize(bs, [observeShifted(bs[0]!, -0.03), observe(bs[1]!), observeShifted(bs[2]!, 0.06), observe(byId(bs, 4))]);
    expect(r2.kind).toBe('ok');
    if (r2.kind === 'ok') {
      expect(r2.used.map((u) => u.markerId)).toEqual([1, 2, 4]);
      expect(r2.outliers.map((o) => o.markerId)).toEqual([3]);
      expect(r2.consistency).toBe('consistent');
    }
  });

  it('equal-size incompatible clusters → conflict, independent of input order', () => {
    const bs = room4();
    const obs = [observe(bs[0]!), observe(bs[1]!), observeShifted(bs[2]!, 0.5), observeShifted(byId(bs, 4), 0.5)];
    for (const o of [obs, [...obs].reverse(), [obs[2]!, obs[0]!, obs[3]!, obs[1]!]]) {
      const r = relocalize(bs, o);
      expect(r.kind).toBe('conflict');
      if (r.kind === 'conflict') expect(r.reason).toBe('tie');
    }
  });

  it('all-suspect agreement cannot relocalize', () => {
    let bs = room();
    bs = setStatus(setStatus(bs, 1, 1, 'suspect'), 2, 1, 'suspect');
    const r = relocalize(bs, [observe(bs[0]!), observe(bs[1]!)]);
    expect(r.kind).toBe('conflict');
    if (r.kind === 'conflict') expect(r.reason).toBe('suspect-only');
  });

  it('an all-suspect cluster does not outvote an active marker, nor tie with it', () => {
    let bs = room();
    bs = setStatus(setStatus(bs, 2, 1, 'suspect'), 3, 1, 'suspect');
    // B and C were moved together (agree with each other), A is in place.
    const r = relocalize(bs, [observe(bs[0]!), observeShifted(bs[1]!, 0.5), observeShifted(bs[2]!, 0.5)]);
    expect(r.kind).toBe('conflict');
    if (r.kind === 'conflict') expect(r.reason).toBe('suspect-only');
  });

  it('one active + one suspect agreeing → ok but unverified', () => {
    const bs = setStatus(room(), 2, 1, 'suspect');
    const r = relocalize(bs, [observe(bs[0]!), observe(bs[1]!)]);
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') {
      expect(r.consistency).toBe('unverified');
      expect(r.verified).toBe(false);
    }
  });

  it('invalid poses are rejected, not averaged', () => {
    const bs = room();
    const bad: MarkerObservation = { ...observe(bs[1]!), sessionFromMarker: { t: [NaN, 0, 0], q: [0, 0, 0, 1] } };
    const nonUnit: MarkerObservation = { ...observe(bs[2]!), sessionFromMarker: { t: [0, 0, 0], q: [0, 0, 0, 2] } };
    const r = relocalize(bs, [observe(bs[0]!), bad, nonUnit]);
    expect(r.rejected).toMatchObject([
      { markerId: 2, reason: 'invalid-pose' },
      { markerId: 3, reason: 'invalid-pose' },
    ]);
    expect(r.kind === 'ok' && r.consistency).toBe('unverified');
  });

  it('result does not depend on observation order (random permutations)', () => {
    const bs = room4();
    const obs = [observe(bs[0]!), observeShifted(bs[1]!, 0.3), observe(bs[2]!), observe(byId(bs, 4))];
    const ref = relocalize(bs, obs);
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let k = 0; k < 20; k++) {
      const p = [...obs].sort(() => rnd() - 0.5);
      const r = relocalize(bs, p);
      expect(r.kind).toBe(ref.kind);
      if (r.kind === 'ok' && ref.kind === 'ok') {
        expect([...r.used].sort((a, b) => a.markerId - b.markerId)).toEqual([...ref.used].sort((a, b) => a.markerId - b.markerId));
        expect(norm(sub(r.sessionFromRoom.t, ref.sessionFromRoom.t))).toBeLessThan(1e-12);
      }
    }
  });
});

describe('relocalize: agreement at anchor targets', () => {
  // Two markers 30 cm apart; B observed with a 2° heading error about A.
  const close = (): MarkerBinding[] => {
    let bs: MarkerBinding[] = [];
    bs = bindMarker(bs, { markerId: 1, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(0, 0, 0) }, T).bindings;
    return bindMarker(bs, { markerId: 2, sizeM: 0.17, surface: 'floor', roomFromMarker: flat(0.3, 0, 0) }, T).bindings;
  };
  const twist = (b: MarkerBinding) => observe(b, compose(flat(0, 0, (2 * Math.PI) / 180), b.roomFromMarker));
  it('agree at the markers → ok', () => {
    const bs = close();
    expect(relocalize(bs, [observe(bs[0]!), twist(bs[1]!)]).kind).toBe('ok');
  });
  it('but disagree at an anchor 4 m away (≈ 14 cm) → conflict', () => {
    const bs = close();
    const r = relocalize(bs, [observe(bs[0]!), twist(bs[1]!)], undefined, { evalPointsRoom: [[4, 0, -1]] });
    expect(r.kind).toBe('conflict');
    if (r.kind === 'conflict') expect(r.spreadM).toBeGreaterThan(0.1);
  });
  it('nearby anchors do not change the result; non-finite points are ignored; too many is refused', () => {
    const bs = close();
    expect(relocalize(bs, [observe(bs[0]!), twist(bs[1]!)], undefined, { evalPointsRoom: [[0.5, 0, 0.2], [NaN, 0, 0]] }).kind).toBe('ok');
    const many = Array.from({ length: 257 }, () => [0, 0, 0] as [number, number, number]);
    expect(() => relocalize(bs, [observe(bs[0]!)], undefined, { evalPointsRoom: many })).toThrow(RangeError);
  });
});

describe('maximalCliques', () => {
  it('finds triangles and does not merge a path', () => {
    const edges = new Set(['0-1', '1-2', '0-2', '2-3']);
    const adj = (i: number, j: number) => edges.has(`${Math.min(i, j)}-${Math.max(i, j)}`);
    expect(maximalCliques(4, adj).sort()).toEqual([[0, 1, 2], [2, 3]].sort());
    const path = new Set(['0-1', '1-2']);
    expect(maximalCliques(3, (i, j) => path.has(`${Math.min(i, j)}-${Math.max(i, j)}`)).sort()).toEqual([[0, 1], [1, 2]].sort());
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
