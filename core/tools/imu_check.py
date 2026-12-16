#!/usr/bin/env python3
"""
Measure a phone's IMU against the reference camera poses of the same recording.

A recording from the Unity sample's «Сравнить с ARCore» mode carries ARCore's camera pose on every frame (ARFR2
"gtFrame":"world") and, with ArMapArCoreReference.recordImu, the gyroscope and accelerometer as Unity delivered them,
not yet given to the tracker: their axes, clock offset and noise are unknown. This tool finds them:

  core/tools/tracker_replay FILE.arfr --no-imu --dump /tmp/rec.dump
  python3 core/tools/imu_check.py FILE.arfr /tmp/rec.dump [--json] [--reference native]

--reference native: a recording without ARCore (phone without it) has no reference poses; the tracker's own poses
from the dump stand in. Fine for the gyroscope (the tracker's rotation is good to a degree or so); the accelerometer
scale check then measures our tracker's scale, not the sensor.

1. Axes and clock: the camera's angular rate from consecutive reference poses against the gyroscope, for every IMU time
   offset in ±300 ms: the best rotation camera ← device (orthogonal Procrustes) and offset are the ones with the least
   residual. The header's own offset is reported next to it.
2. Gyro bias and noise (residual of 1. in the device frame).
3. Accelerometer: specific force turned into the reference world with the reference rotation; its mean should be
   (0, +9.81, 0) in a Y-up world, and |a| ≈ 9.81 m/s² at rest. Over 2 s windows, the reference displacement against
   the doubly integrated acceleration (scale, initial velocity, offset and a constant bias per window): the median
   ratio says whether the reference's metres and the accelerometer's agree; its spread says how well a window
   observes scale with this sensor.

On a synthetic export (prototypes/visual-tracking export-frames --imu) it should find camera ← device
diag(1, −1, −1), +30 ms and the simulator's biases; CI checks that (native-replay.yml).
Needs numpy.
"""
import json
import struct
import sys

import numpy as np


def header(path):
    with open(path, 'rb') as f:
        magic = f.read(6)
        if magic not in (b'ARFR1\n', b'ARFR2\n'):
            raise SystemExit(f'{path}: not a frame file')
        n = struct.unpack('<I', f.read(4))[0]
        return json.loads(f.read(n))


def load_dump(path):
    F, I = [], []
    for line in open(path):
        a = line.split()
        if not a:
            continue
        (F if a[0] == 'F' else I).append([float(x) for x in a[1:]])
    return np.array(F), np.array(I)


def so3_log(R):
    c = np.clip((np.trace(R) - 1) / 2, -1, 1)
    th = np.arccos(c)
    w = np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]])
    if th < 1e-9:
        return w / 2
    return w * th / (2 * np.sin(th))


def procrustes(A, B):
    """Rotation C minimising Σ|a − C b|² for rows a of A, b of B."""
    U, _, Vt = np.linalg.svd(A.T @ B)
    D = np.diag([1, 1, np.sign(np.linalg.det(U @ Vt))])
    return U @ D @ Vt


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    as_json = '--json' in sys.argv
    native_ref = 'native' in sys.argv[sys.argv.index('--reference') + 1:sys.argv.index('--reference') + 2] if '--reference' in sys.argv else False
    args = [a for a in args if a != 'native']
    if len(args) != 2:
        raise SystemExit(__doc__)
    h = header(args[0])
    F, I = load_dump(args[1])
    if len(I) < 50:
        raise SystemExit('the recording holds no IMU samples')
    t = F[:, 0] / 1000.0
    Rg = F[:, 15:24].reshape(-1, 3, 3)  # reference cam_from_world (CV axes)
    tg = F[:, 24:27]
    if native_ref:  # the tracker's own cam_from_map, where it had a pose
        Rg = np.where((F[:, 1] > 0)[:, None, None], F[:, 3:12].reshape(-1, 3, 3), 0.0)
        tg = F[:, 12:15]
    has_ref = np.abs(Rg).sum(axis=(1, 2)) > 0.5
    ti = I[:, 0] / 1000.0
    gyro, acc = I[:, 1:4], I[:, 4:7]
    out = {'frames': int(len(F)), 'referenceFrames': int(has_ref.sum()), 'imuSamples': int(len(I)),
           'imuRateHz': float((len(ti) - 1) / (ti[-1] - ti[0])) if ti[-1] > ti[0] else 0.0,
           'headerOffsetMs': float(h.get('imu', {}).get('offsetMs', 0.0)), 'reference': 'native' if native_ref else 'file'}

    # 1. Camera angular rate (camera frame) between consecutive reference frames.
    k = np.nonzero(has_ref[:-1] & has_ref[1:] & (np.diff(t) > 1e-3) & (np.diff(t) < 0.2))[0]
    # cam_from_world: R(i+1) = exp(−[ω]dt)·R(i) for a camera turning at ω (camera axes).
    w_cam = np.array([-so3_log(Rg[i + 1] @ Rg[i].T) / (t[i + 1] - t[i]) for i in k])
    t_mid = (t[k] + t[k + 1]) / 2
    moving = np.linalg.norm(w_cam, axis=1) > 0.05
    best = None
    for off_ms in np.arange(-300, 301, 2):
        g = np.stack([np.interp(t_mid + off_ms / 1000.0, ti, gyro[:, c]) for c in range(3)], 1)
        inside = (t_mid + off_ms / 1000.0 > ti[0]) & (t_mid + off_ms / 1000.0 < ti[-1])
        m = inside & moving
        if m.sum() < 20:
            continue
        gm = g[m] - g[m].mean(0)
        wm = w_cam[m] - w_cam[m].mean(0)
        C = procrustes(wm, gm)
        res = w_cam[m] - (g[m] @ C.T)
        bias_cam = res.mean(0)
        rms = float(np.sqrt(((res - bias_cam) ** 2).sum(1).mean()))
        if best is None or rms < best[0]:
            best = (rms, off_ms, C, bias_cam, int(m.sum()))
    if best is None:
        raise SystemExit('too little rotation with a reference to fit the gyroscope')
    rms, off_ms, C, bias_cam, n = best
    out['imuMinusCameraMs'] = float(off_ms)
    out['cameraFromDevice'] = [round(float(x), 4) for x in C.ravel()]
    out['cameraFromDeviceRounded'] = [int(round(float(x))) for x in C.ravel()] if np.all(np.abs(np.abs(C) - np.round(np.abs(C))) < 0.1) else None
    out['gyroBiasRadS'] = [round(float(x), 5) for x in C.T @ (-bias_cam)]
    out['gyroResidualRadS'] = round(rms, 5)
    out['gyroPairs'] = n

    # 3. Accelerometer in the reference world (Y up), with the fitted axes and offset.
    tc = ti - off_ms / 1000.0  # IMU times on the camera clock
    ok = (tc > t[0]) & (tc < t[-1])
    j = np.clip(np.searchsorted(t, tc), 1, len(t) - 1)
    near = np.where(np.abs(t[j] - tc) < np.abs(t[j - 1] - tc), j, j - 1)
    ok &= has_ref[near]
    R_wc = np.transpose(Rg[near], (0, 2, 1))
    f_w = np.einsum('nij,jk,nk->ni', R_wc, C, acc)
    if ok.sum() > 10:
        out['accelNormMean'] = round(float(np.linalg.norm(acc[ok], axis=1).mean()), 4)
        out['accelWorldMean'] = [round(float(x), 4) for x in f_w[ok].mean(0)]
    # Windowed scale: reference displacement s·Δp against the integrated acceleration.
    centres = -np.einsum('nji,nj->ni', Rg, tg)
    gvec = np.array([0, -9.80665, 0])
    ratios = []
    W = 2.0
    for t0 in np.arange(t[0], t[-1] - W, W / 2):
        fm = (t >= t0) & (t <= t0 + W)
        im = ok & (tc >= t0) & (tc <= t0 + W)
        if not has_ref[fm].all() or im.sum() < 30:
            continue
        tt, a = tc[im], f_w[im] + gvec
        dd = np.diff(tt, prepend=tt[0])
        am = np.vstack([a[:1], (a[1:] + a[:-1]) / 2])
        v = np.cumsum(am * dd[:, None], 0)
        vm = np.vstack([v[:1], (v[1:] + v[:-1]) / 2])
        p = np.cumsum(vm * dd[:, None], 0)
        tf = t[fm]
        P = np.stack([np.interp(tf, tt, p[:, c]) for c in range(3)], 1)
        dp = centres[fm] - centres[fm][0]
        if np.linalg.norm(dp, axis=1).max() < 0.05:
            continue
        tau = tf - t0
        rows, rhs = [], []
        for r in range(len(tf)):
            for c in range(3):
                row = np.zeros(10)
                row[0] = dp[r, c]
                row[1 + c] = -tau[r]
                row[4 + c] = -tau[r] ** 2 / 2
                row[7 + c] = -1
                rows.append(row)
                rhs.append(P[r, c])
        x = np.linalg.lstsq(np.array(rows), np.array(rhs), rcond=None)[0]
        ratios.append(x[0])
    if ratios:
        q = np.percentile(ratios, [25, 50, 75])
        out['scaleWindows'] = len(ratios)
        out['accelScaleMedian'] = round(float(q[1]), 4)
        out['accelScaleIqr'] = [round(float(q[0]), 4), round(float(q[2]), 4)]

    if as_json:
        print(json.dumps(out))
        return
    print(f"frames {out['frames']} (reference on {out['referenceFrames']}), IMU {out['imuSamples']} samples, {out['imuRateHz']:.1f} Hz")
    print(f"IMU − camera clock: {off_ms:+.0f} ms (header {out['headerOffsetMs']:+.1f} ms)")
    print('camera ← device:', np.array2string(C, precision=3, suppress_small=True).replace('\n', ''))
    print(f"gyro bias {out['gyroBiasRadS']} rad/s, residual {rms:.4f} rad/s over {n} frame pairs")
    if 'accelNormMean' in out:
        print(f"|accel| mean {out['accelNormMean']:.3f} m/s², world mean {out['accelWorldMean']} (Y up: ≈ [0, 9.81, 0])")
    if ratios:
        print(f"reference / accelerometer scale over {len(ratios)} windows of {W:.0f} s: median {q[1]:.3f}, IQR {q[0]:.3f}–{q[2]:.3f}")


if __name__ == '__main__':
    main()
