# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-12T09:13:54.510Z, label after-imu, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU synthetic 60 Hz (sim/imu.ts), 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.11 / 0.21 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.6 | 0.5 % | 0.3 % | 0 / 0 | 0.9 (0.6) | 0 | 13.0 / 44.4 | 26, 7.75 / 116.19 / 134.39 |
| walk-3m | ok | 100 % | 2.1 / 6.8 | 0.33 / 0.51 | 0.6 / 0.14 | 27.9 / 6.73 (reacquired) | 5.0 | 0.5 % | 0.7 % | 0 / 0 | 7.4 (5.0), 2.2 (1.3) | 0 | 12.8 / 28.3 | 71, 6.22 / 33.54 / 64.83 |
| pure-rotation | ok | 63 % | 1.3 / 6.1 | 0.19 / 0.52 | 0.7 / 0.21 | 2.4 / 0.00 (lost) | 2.3 | — | — | 2 / 2 (2.9 s) | — | 0 | 10.7 / 18.0 | 12, 0.70 / 3.62 / 3.62 |
| floor-only | ok | 100 % | 0.8 / 1.8 | 0.15 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 0.9 | 0.0 % | 0.4 % | 0 / 0 | 1.2 (0.9) | 0 | 11.7 / 20.8 | 26, 4.33 / 10.01 / 27.43 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 3.8 | 0, — / — / — |
| motion-blur | ok | 97 % | 2.4 / 6.2 | 0.24 / 0.56 | 1.1 / 0.19 | 5.2 / 1.19 (lost) | 2.2 | 2.2 % | 1.9 % | 1 / 1 (0.5 s) | 1.0 (0.6) | 0 | 11.7 / 21.4 | 26, 3.56 / 10.59 / 11.21 |
| dynamic-object | ok | 100 % | 1.0 / 2.3 | 0.34 / 0.55 | 0.6 / 0.13 | 11.0 / 2.19 (reacquired) | 2.3 | 1.8 % | 1.0 % | 0 / 0 | 2.7 (2.3) | 0 | 12.3 / 23.8 | 26, 3.76 / 12.52 / 17.34 |
| interruption | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.21 | 0.4 / 0.10 | 11.0 / 2.19 (reacquired) | 0.5 | 1.0 % | 0.2 % | 0 / 0 | 1.1 (0.5) | 0 | 12.0 / 21.9 | 22, 3.67 / 10.09 / 10.84 |
| repeated-frames | ok | 100 % | 1.1 / 2.6 | 0.27 / 0.58 | 0.6 / 0.19 | 11.0 / 2.19 (reacquired) | 1.5 | 0.2 % | 0.7 % | 0 / 0 | 0.8 (1.5) | 0 | 11.7 / 21.4 | 27, 4.36 / 10.73 / 12.06 |
| room-loop | ok | 100 % | 3.0 / 7.5 | 0.72 / 1.44 | 0.7 / 0.12 | 27.6 / 10.63 (reacquired) | 3.3 | 1.0 % | 0.3 % | 0 / 0 | 3.2 (3.3) | 0 | 12.4 / 24.2 | 96, 5.30 / 10.98 / 14.65 |
| large-area | ok | 100 % | 8.8 / 20.7 | 0.75 / 1.70 | 1.9 / 0.23 | 32.5 / 13.94 (reacquired) | 10.1 | 1.5 % | 0.7 % | 0 / 0 | 13.8 (10.1), 20.8 (20.7) | 0 | 12.8 / 24.6 | 167, 4.13 / 9.64 / 23.92 |
| fast-turn | ok | 100 % | 1.1 / 3.7 | 0.16 / 0.36 | 1.0 / 0.22 | 5.0 / 1.12 (lost) | 2.0 | 9.0 % | 1.8 % | 1 / 1 (0.1 s) | 0.9 (1.0) | 0 | 11.5 / 21.7 | 26, 3.01 / 10.22 / 11.09 |
| occlusion | ok | 96 % | 2.1 / 6.4 | 0.22 / 0.62 | 1.3 / 0.21 | 5.0 / 1.19 (lost) | 2.6 | 1.4 % | 2.2 % | 1 / 1 (0.8 s) | 2.5 (1.5) | 0 | 11.8 / 20.7 | 18, 2.72 / 17.98 / 17.98 |
| twin-walls | ok | 100 % | 9.6 / 15.5 | 0.82 / 1.51 | 1.6 / 0.19 | 21.4 / 5.16 (reacquired) | 5.7 | 0.0 % | 1.1 % | 0 / 0 | 6.1 (5.7) | 0 | 12.0 / 23.5 | 58, 7.01 / 16.35 / 18.32 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.24 | 0.5 / 0.10 | 11.0 / 2.19 (reacquired) | 0.6 | 0.9 % | 0.3 % | 0 / 0 | 0.7 (0.6) | 87 | 11.8 / 18.6 | 13, 5.70 / 12.52 / 12.52 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.10 | — | 57 | 150.5 | 129 | 591 | 174 | 125 | initialized 1, imu-synced 1, marker-reacquired 1 |
| walk-3m | 2.3 / 6.8 | 0.37 | — | 62 | 103.7 | 140 | 1198 | 483 | 253 | initialized 1, imu-synced 1, marker-reacquired 2, inertial-bridge 3, relocalized 1, loop-rejected 1, loop-closed 1 |
| pure-rotation | 1.8 / 6.1 | 0.14 | 1.7, 4.0 | 96 | 33.4 | 136 | 176 | 31 | 37 | initialized 1, imu-synced 1, inertial-bridge 12, lost 2, relocalized 2, drifting-map-dropped 1, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.17 | — | 75 | 84.0 | 107 | 613 | 188 | 129 | initialized 1, imu-synced 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 714 | 17.9 | 114 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 3.1 / 6.2 | 0.30 | 0.5 | 78 | 57.4 | 135 | 618 | 167 | 130 | initialized 1, imu-synced 1, inertial-bridge 7, lost 1, relocalized 1, loop-rejected 1, loop-closed 1, marker-reacquired 1 |
| dynamic-object | 1.2 / 2.3 | 0.47 | — | 71 | 54.0 | 124 | 615 | 182 | 130 | initialized 1, imu-synced 1, marker-reacquired 1 |
| interruption | 0.8 / 1.2 | 0.11 | — | 75 | 65.3 | 139 | 566 | 158 | 119 | initialized 1, imu-synced 1, frame-gap 1, loop-closed 1, marker-reacquired 1 |
| repeated-frames | 1.4 / 2.6 | 0.32 | — | 77 | 70.1 | 145 | 599 | 172 | 126 | initialized 1, imu-synced 1, marker-reacquired 1 |
| room-loop | 3.4 / 7.5 | 0.88 | — | 70 | 46.0 | 153 | 1173 | 442 | 247 | initialized 1, imu-synced 1, loop-closed 1, marker-reacquired 1 |
| large-area | 9.4 / 20.7 | 0.71 | — | 68 | 81.7 | 185 | 1376 | 600 | 290 | initialized 1, imu-synced 1, marker-reacquired 2 |
| fast-turn | 1.3 / 3.7 | 0.17 | 0.1 | 78 | 52.4 | 155 | 601 | 156 | 127 | initialized 1, imu-synced 1, inertial-bridge 7, lost 1, relocalized 3, loop-closed 1, marker-reacquired 1 |
| occlusion | 2.7 / 6.4 | 0.28 | 0.8 | 80 | 65.2 | 139 | 601 | 168 | 127 | initialized 1, imu-synced 1, inertial-bridge 9, lost 1, relocalized 1, loop-closed 1, marker-reacquired 1 |
| twin-walls | 11.3 / 15.5 | 1.05 | — | 71 | 83.4 | 129 | 1099 | 379 | 232 | initialized 1, imu-synced 1, loop-closed 1, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 7100 | 0.4 | 145 | 0 | 0 | 0 | — |
| moved-marker | 0.7 / 1.5 | 0.10 | — | 77 | 62.8 | 122 | 605 | 187 | 128 | initialized 1, imu-synced 1, marker-conflict 87, marker-reacquired 1 |

Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):

| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |
|---|---|---|---|---|---|---|
| walk-1m | 0 | 0 | — | — | — | 0 |
| walk-3m | 1 | 0 | 33.5 / 6.5 / 47 | 2.8 / 0.59 | 2.8→1.3 | 1 |
| pure-rotation | 0 | 0 | — | — | — | 0 |
| floor-only | 0 | 0 | — | — | — | 0 |
| low-texture | 0 | 0 | — | — | — | 0 |
| motion-blur | 1 | 0 | 14.8 / 2.1 / 51 | 6.5 / 0.65 | 6.2→0.3 | 1 |
| dynamic-object | 0 | 0 | — | — | — | 0 |
| interruption | 1 | 0 | 14.8 / 1.7 / 37 | 1.5 / 0.19 | 0.8→1.1 | 0 |
| repeated-frames | 0 | 0 | — | — | — | 0 |
| room-loop | 1 | 0 | 28.6 / 9.7 / 67 | 6.5 / 1.25 | 7.4→1.3 | 0 |
| large-area | 0 | 0 | — | — | — | 0 |
| fast-turn | 1 | 0 | 14.7 / 1.9 / 47 | 1.4 / 0.09 | 2.0→0.5 | 0 |
| occlusion | 1 | 0 | 14.7 / 1.9 / 41 | 7.3 / 0.94 | 6.4→1.3 | 0 |
| twin-walls | 1 | 0 | 25.9 / 5.8 / 34 | 15.8 / 1.74 | 14.8→5.1 | 0 |
| wrong-marker | 0 | 0 | — | — | — | 0 |
| moved-marker | 0 | 0 | — | — | — | 0 |

