/**
 * Synthetic camera video (Y4M) for Chromium's fake capture device: the first
 * seconds of the SYNTHETIC walk-1m scenario (marker in view, then turning
 * away and walking), rendered by ray casting. Chromium loops the file.
 */
import { writeFileSync } from 'node:fs';
import { renderGray } from '../sim/scene.ts';
import { scenario } from '../sim/scenarios.ts';

export const FAKE = { width: 640, height: 480, fps: 15, seconds: 9, hfovDeg: 65 };

export function writeY4m(path: string): void {
  const { width: W, height: H, fps } = FAKE;
  const f = W / 2 / Math.tan((FAKE.hfovDeg * Math.PI) / 360);
  const K = { fx: f, fy: f, cx: (W - 1) / 2, cy: (H - 1) / 2, width: W, height: H };
  const s = scenario('walk-1m');
  const parts: Buffer[] = [Buffer.from(`YUV4MPEG2 W${W} H${H} F${fps}:1 Ip A1:1 C420jpeg\n`)];
  const n = FAKE.seconds * fps;
  for (let i = 0; i < n; i++) {
    const g = renderGray(K, s.traj.at(i / fps), s.scene, { noise: 2 });
    parts.push(Buffer.from('FRAME\n'), Buffer.from(g.buffer, g.byteOffset, g.byteLength), Buffer.alloc((W / 2) * (H / 2) * 2, 128));
  }
  writeFileSync(path, Buffer.concat(parts));
}
