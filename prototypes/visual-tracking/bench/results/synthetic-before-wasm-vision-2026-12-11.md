# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-11T21:32:59.750Z, label before-wasm-vision, local BA C++/WASM (core/src/ba.cpp), KLT/detector/PnP TS (src/vision.ts), IMU synthetic 60 Hz (sim/imu.ts), 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.11 / 0.21 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.6 | 0.5 % | 0.3 % | 0 / 0 | 0.9 (0.6) | 0 | 14.8 / 25.8 | 26, 1.11 / 2.08 / 2.72 |
| walk-3m | ok | 100 % | 2.2 / 6.8 | 0.36 / 0.66 | 0.6 / 0.14 | 27.9 / 6.73 (reacquired) | 5.0 | 0.5 % | 0.7 % | 0 / 0 | 7.4 (5.0), 3.6 (3.0) | 0 | 15.4 / 27.3 | 74, 1.19 / 3.06 / 8.93 |
| pure-rotation | ok | 63 % | 1.3 / 6.1 | 0.19 / 0.52 | 0.7 / 0.21 | 2.4 / 0.00 (lost) | 2.3 | — | — | 2 / 2 (2.9 s) | — | 0 | 13.2 / 23.0 | 12, 0.34 / 0.88 / 0.88 |
| floor-only | ok | 100 % | 0.8 / 1.8 | 0.15 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 0.9 | 0.0 % | 0.4 % | 0 / 0 | 1.2 (0.9) | 0 | 14.8 / 22.9 | 26, 1.02 / 1.41 / 1.51 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 6.0 | 0, — / — / — |
| motion-blur | ok | 97 % | 2.5 / 6.7 | 0.25 / 0.56 | 1.2 / 0.19 | 5.2 / 1.19 (lost) | 2.2 | 2.2 % | 1.9 % | 1 / 1 (0.5 s) | 6.1 (6.7) | 0 | 14.8 / 25.7 | 27, 0.80 / 1.35 / 1.52 |
| dynamic-object | ok | 100 % | 1.0 / 2.3 | 0.34 / 0.55 | 0.6 / 0.13 | 11.0 / 2.19 (reacquired) | 2.3 | 1.8 % | 1.0 % | 0 / 0 | 2.7 (2.3) | 0 | 15.1 / 23.8 | 26, 0.98 / 2.51 / 3.41 |
| interruption | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.23 | 0.4 / 0.10 | 11.0 / 2.19 (reacquired) | 0.8 | 0.6 % | 0.4 % | 0 / 0 | 0.9 (0.8) | 0 | 15.2 / 25.5 | 23, 0.92 / 1.27 / 1.68 |
| repeated-frames | ok | 100 % | 1.1 / 2.6 | 0.27 / 0.58 | 0.6 / 0.19 | 11.0 / 2.19 (reacquired) | 1.5 | 0.2 % | 0.7 % | 0 / 0 | 0.8 (1.5) | 0 | 14.5 / 24.5 | 27, 1.04 / 1.35 / 1.61 |
| room-loop | ok | 100 % | 3.8 / 7.9 | 0.83 / 1.46 | 0.7 / 0.12 | 27.6 / 10.63 (reacquired) | 7.7 | 0.6 % | 0.7 % | 0 / 0 | 7.4 (7.7) | 0 | 16.3 / 26.8 | 99, 0.99 / 1.58 / 4.25 |
| large-area | ok | 100 % | 8.8 / 20.7 | 0.75 / 1.70 | 1.9 / 0.23 | 32.5 / 13.94 (reacquired) | 10.1 | 1.5 % | 0.7 % | 0 / 0 | 13.8 (10.1), 20.8 (20.7) | 0 | 16.3 / 25.5 | 167, 0.88 / 1.39 / 3.29 |
| fast-turn | ok | 100 % | 1.1 / 3.7 | 0.16 / 0.36 | 1.0 / 0.22 | 5.0 / 1.12 (lost) | 2.0 | 9.0 % | 1.8 % | 1 / 1 (0.1 s) | 2.4 (2.5) | 0 | 13.8 / 23.4 | 27, 0.68 / 1.61 / 3.39 |
| occlusion | ok | 96 % | 2.3 / 6.7 | 0.25 / 0.67 | 1.4 / 0.24 | 5.0 / 1.19 (lost) | 2.6 | 1.4 % | 2.2 % | 1 / 1 (0.8 s) | 7.5 (6.6) | 0 | 14.2 / 23.3 | 20, 0.80 / 1.06 / 1.27 |
| twin-walls | ok | 100 % | 9.7 / 15.5 | 0.81 / 1.51 | 1.5 / 0.16 | 21.4 / 5.16 (reacquired) | 14.7 | 3.0 % | 2.8 % | 0 / 0 | 14.7 (14.7) | 0 | 15.3 / 23.6 | 59, 1.15 / 2.55 / 3.07 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.2 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.24 | 0.5 / 0.10 | 11.0 / 2.19 (reacquired) | 0.6 | 0.9 % | 0.3 % | 0 / 0 | 0.7 (0.6) | 87 | 15.2 / 21.9 | 13, 1.16 / 1.74 / 1.74 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.10 | — | 63 | 67.7 | 125 | 591 | 174 | 125 | initialized 1, imu-synced 1, marker-reacquired 1 |
| walk-3m | 2.4 / 6.8 | 0.39 | — | 56 | 107.5 | 140 | 1198 | 481 | 253 | initialized 1, imu-synced 1, marker-reacquired 2, inertial-bridge 3, relocalized 1 |
| pure-rotation | 1.8 / 6.1 | 0.14 | 1.7, 4.0 | 78 | 38.4 | 136 | 176 | 31 | 37 | initialized 1, imu-synced 1, inertial-bridge 12, lost 2, relocalized 2, drifting-map-dropped 1, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.17 | — | 63 | 77.0 | 134 | 613 | 188 | 129 | initialized 1, imu-synced 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 468 | 21.0 | 106 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 3.2 / 6.7 | 0.31 | 0.5 | 64 | 70.8 | 132 | 619 | 168 | 131 | initialized 1, imu-synced 1, inertial-bridge 7, lost 1, relocalized 1, marker-reacquired 1 |
| dynamic-object | 1.2 / 2.3 | 0.47 | — | 62 | 63.3 | 124 | 615 | 182 | 130 | initialized 1, imu-synced 1, marker-reacquired 1 |
| interruption | 0.8 / 1.2 | 0.11 | — | 62 | 55.7 | 129 | 567 | 157 | 120 | initialized 1, imu-synced 1, frame-gap 1, marker-reacquired 1 |
| repeated-frames | 1.4 / 2.6 | 0.32 | — | 65 | 72.9 | 146 | 599 | 172 | 126 | initialized 1, imu-synced 1, marker-reacquired 1 |
| room-loop | 4.3 / 7.9 | 1.03 | — | 58 | 41.1 | 173 | 1172 | 443 | 247 | initialized 1, imu-synced 1, marker-reacquired 1 |
| large-area | 9.4 / 20.7 | 0.71 | — | 58 | 68.5 | 172 | 1376 | 600 | 290 | initialized 1, imu-synced 1, marker-reacquired 2 |
| fast-turn | 1.4 / 3.7 | 0.18 | 0.1 | 67 | 58.1 | 140 | 599 | 155 | 126 | initialized 1, imu-synced 1, inertial-bridge 7, lost 1, relocalized 3, marker-reacquired 1 |
| occlusion | 3.0 / 6.7 | 0.30 | 0.8 | 69 | 61.0 | 133 | 596 | 166 | 126 | initialized 1, imu-synced 1, inertial-bridge 9, lost 1, relocalized 1, marker-reacquired 1 |
| twin-walls | 11.4 / 15.5 | 1.06 | — | 61 | 81.1 | 155 | 1097 | 377 | 231 | initialized 1, imu-synced 1, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 6259 | 0.3 | 140 | 0 | 0 | 0 | — |
| moved-marker | 0.7 / 1.5 | 0.10 | — | 63 | 68.0 | 130 | 605 | 187 | 128 | initialized 1, imu-synced 1, marker-conflict 87, marker-reacquired 1 |

