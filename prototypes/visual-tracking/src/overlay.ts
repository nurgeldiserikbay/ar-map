/**
 * Virtual content for the demo, as 2D segments (DOM-free so it is testable):
 * a cube standing on the marker, map axes and a 1 m floor grid. If tracking
 * is right, they stay glued to the floor after the marker leaves the view.
 */
import { project, type Intrinsics, type Px } from './camera.ts';
import { camFromWorldOfGL, type Pose, type Vec3 } from './geometry.ts';

export interface Segment {
  a: Px;
  b: Px;
  kind: 'cube' | 'x' | 'y' | 'z' | 'grid';
}

function clipProject(K: Intrinsics, pose: Pose, a: Vec3, b: Vec3, kind: Segment['kind'], out: Segment[]): void {
  const T = camFromWorldOfGL(pose);
  // Clip the segment to the near plane (z > 0.05 m) before projecting.
  const za = T.R[6]! * a[0] + T.R[7]! * a[1] + T.R[8]! * a[2] + T.t[2];
  const zb = T.R[6]! * b[0] + T.R[7]! * b[1] + T.R[8]! * b[2] + T.t[2];
  const near = 0.05;
  if (za < near && zb < near) return;
  let A = a;
  let B = b;
  if (za < near || zb < near) {
    const s = (near - za) / (zb - za);
    const P: Vec3 = [a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1]), a[2] + s * (b[2] - a[2])];
    if (za < near) A = P;
    else B = P;
  }
  const pa = project(K, T, A, near * 0.99);
  const pb = project(K, T, B, near * 0.99);
  if (pa && pb) out.push({ a: pa, b: pb, kind });
}

export function sceneSegments(K: Intrinsics, pose: Pose, cubeM: number, gridHalfM = 2): Segment[] {
  const out: Segment[] = [];
  const h = cubeM / 2;
  const c: Vec3[] = [];
  for (const y of [0, cubeM]) for (const [x, z] of [[-h, -h], [h, -h], [h, h], [-h, h]] as const) c.push([x, y, z]);
  for (let i = 0; i < 4; i++) {
    clipProject(K, pose, c[i]!, c[(i + 1) % 4]!, 'cube', out);
    clipProject(K, pose, c[4 + i]!, c[4 + ((i + 1) % 4)]!, 'cube', out);
    clipProject(K, pose, c[i]!, c[4 + i]!, 'cube', out);
  }
  clipProject(K, pose, [0, 0, 0], [0.3, 0, 0], 'x', out);
  clipProject(K, pose, [0, 0, 0], [0, 0.3, 0], 'y', out);
  clipProject(K, pose, [0, 0, 0], [0, 0, 0.3], 'z', out);
  for (let v = -gridHalfM; v <= gridHalfM; v += 0.5) {
    clipProject(K, pose, [v, 0, -gridHalfM], [v, 0, gridHalfM], 'grid', out);
    clipProject(K, pose, [-gridHalfM, 0, v], [gridHalfM, 0, v], 'grid', out);
  }
  return out;
}
