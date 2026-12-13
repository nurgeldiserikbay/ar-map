import { describe, expect, it } from 'vitest';
import { camFromMapVia, solveMapInWorld, triangulateRays, turnY, type SpotMatch } from '../src/place-print.ts';
import { cameraCenter, expSO3, rtCompose, rtInverse, vadd, vnorm, vsub, vunit, type Rt, type Vec3 } from '../src/geometry.ts';

function lcg(seed: number) {
  let a = seed;
  return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
}

describe('place print math', () => {
  it('triangulates a spot from two live rays and refuses parallel or behind rays', () => {
    const X: Vec3 = [0.4, 1.1, -2];
    const o1: Vec3 = [0, 1.3, 0.5];
    const o2: Vec3 = [0.6, 1.3, 0.5];
    const x = triangulateRays([
      { origin: o1, dir: vunit(vsub(X, o1)) },
      { origin: o2, dir: vunit(vsub(X, o2)) },
    ])!;
    expect(vnorm(vsub(x, X))).toBeLessThan(1e-6);
    expect(triangulateRays([{ origin: o1, dir: vunit(vsub(X, o1)) }, { origin: [0.01, 1.3, 0.5], dir: vunit(vsub(X, o1)) }])).toBeNull();
    expect(triangulateRays([{ origin: o1, dir: vunit(vsub(o1, X)) }, { origin: o2, dir: vunit(vsub(o2, X)) }])).toBeNull();
  });

  it('finds the map in the world (turn about +Y and shift) with 30 % wrong matches', () => {
    const r = lcg(3);
    const yaw = 0.7;
    const t: Vec3 = [1.2, 0, -0.4];
    const c: Vec3 = [0, 1.3, 1.2]; // print camera centre, map frame
    const ms: SpotMatch[] = [];
    for (let i = 0; i < 60; i++) {
      const Xm: Vec3 = [-2 + 4 * r(), 2 * r(), -3.5 + 1.5 * r()];
      const dir = vunit(vsub(Xm, c));
      const world = i % 10 < 3 ? ([-2 + 4 * r(), 2 * r(), -3 + 2 * r()] as Vec3) : vadd(turnY(yaw, Xm), t);
      ms.push({ world, dir });
    }
    const s = solveMapInWorld(c, ms)!;
    expect(Math.abs(s.yaw - yaw)).toBeLessThan(1e-3);
    expect(vnorm(vsub(s.t, t))).toBeLessThan(5e-3);
    expect(s.inliers).toBeGreaterThanOrEqual(40);
  });

  it('camFromMapVia: cam_from_world composed with world_from_map', () => {
    const fix = { yaw: -0.4, t: [0.3, 0.1, 2] as Vec3 };
    const worldFromMap: Rt = { R: expSO3([0, fix.yaw, 0]), t: fix.t };
    const camFromMap: Rt = { R: expSO3([0.1, 0.3, -0.05]), t: [0.2, -1.2, 0.7] };
    const camFromWorld = rtCompose(camFromMap, rtInverse(worldFromMap));
    const back = camFromMapVia(fix, camFromWorld);
    expect(vnorm(vsub(cameraCenter(back), cameraCenter(camFromMap)))).toBeLessThan(1e-9);
  });
});
