import { describe, expect, it } from 'vitest';
import { cameraGyro } from '../src/runtime.ts';
import { cameraFromDevice } from '../src/imu.ts';
import { mapFromCameraGL } from '../src/geometry.ts';
import { simulateImu } from '../sim/imu.ts';
import { scenario } from '../sim/scenarios.ts';
import { RenderPoseFilter, quatLog } from '../../../sdk/web/src/render-pose.ts';
import { qMul, type Quat, type RigidPose } from '../../../sdk/web/src/math.ts';

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

describe('cameraGyro (render-rate rotation from the gyroscope)', () => {
  for (const angle of [0, 90]) {
    it(`gyroscope readings in camera graphics axes predict the true turn (screen ${angle}°)`, () => {
      const s = scenario('fast-turn');
      const imu = simulateImu(s.traj, { gyroNoise: 0, gyroBias: 0, jitterMs: 0, offsetMs: 30, screenAngleDeg: angle, rateHz: 200 });
      const Rcd = cameraFromDevice(angle);
      const gyro = imu.map((x) => cameraGyro(x, Rcd, 30, null));
      const f = new RenderPoseFilter({ maxHorizonMs: 60 });
      let worst = 0;
      let k = 0;
      for (let t = 1000; t < 4000; t += 97) {
        while (k < gyro.length && gyro[k]!.tMs <= t + 50) f.pushGyro(gyro[k]!.tMs, gyro[k++]!.omega);
        f.reset();
        f.push(t, mapFromCameraGL(s.traj.at(t / 1000)) as RigidPose);
        const p = f.at(t + 50)!;
        const truth = mapFromCameraGL(s.traj.at((t + 50) / 1000)) as RigidPose;
        worst = Math.max(worst, (Math.hypot(...quatLog(qMul(p.q, conj(truth.q)))) * 180) / Math.PI);
      }
      expect(worst).toBeLessThan(0.3);
    });
  }
});
