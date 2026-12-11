# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-11T14:07:06.307Z, label after-vio, IMU synthetic 60 Hz (sim/imu.ts), 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 1.7 / 3.3 | 0.24 / 0.41 | 0.6 / 0.11 | 11.0 / 2.19 (reacquired) | 1.6 | 0.1 % | 0.7 % | 0 / 0 | 1.2 (1.6) | 0 | 13.0 / 26.1 |
| walk-3m | ok | 98 % | 6.8 / 27.5 | 0.80 / 1.88 | 1.8 / 0.30 | 27.9 / 6.73 (reacquired) | 27.5 | 1.6 % | 4.1 % | 1 / 1 (0.6 s) | 27.4 (27.5), 3.7 (2.7) | 0 | 12.0 / 23.9 |
| pure-rotation | ok | 63 % | 1.5 / 8.2 | 0.20 / 0.54 | 0.7 / 0.21 | 2.4 / 0.00 (lost) | 2.1 | — | — | 2 / 2 (2.9 s) | — | 0 | 10.6 / 18.7 |
| floor-only | ok | 100 % | 2.2 / 3.9 | 0.54 / 1.16 | 0.6 / 0.19 | 11.0 / 2.19 (reacquired) | 2.7 | 1.6 % | 1.2 % | 0 / 0 | 2.6 (2.7) | 0 | 11.7 / 20.4 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 4.0 |
| motion-blur | ok | 97 % | 4.5 / 9.7 | 0.42 / 1.09 | 2.0 / 0.29 | 5.2 / 1.19 (lost) | 3.9 | 2.0 % | 3.2 % | 1 / 1 (0.5 s) | 9.6 (9.7) | 0 | 11.6 / 19.9 |
| dynamic-object | ok | 100 % | 1.7 / 3.8 | 0.56 / 1.03 | 1.0 / 0.20 | 11.0 / 2.19 (reacquired) | 3.8 | 0.2 % | 1.8 % | 0 / 0 | 4.1 (3.8) | 0 | 11.8 / 19.6 |
| interruption | ok | 100 % | 1.8 / 3.6 | 0.23 / 0.43 | 0.6 / 0.12 | 11.0 / 2.19 (reacquired) | 1.9 | 0.1 % | 0.9 % | 0 / 0 | 1.4 (1.9) | 0 | 11.6 / 21.7 |
| repeated-frames | ok | 100 % | 2.9 / 5.6 | 0.39 / 0.73 | 1.0 / 0.24 | 11.0 / 2.19 (reacquired) | 2.8 | 0.6 % | 1.3 % | 0 / 0 | 2.3 (2.8) | 0 | 11.7 / 20.0 |
| room-loop | ok | 100 % | 2.7 / 4.7 | 0.72 / 1.53 | 0.6 / 0.12 | 27.6 / 10.63 (reacquired) | 4.5 | 1.6 % | 0.4 % | 0 / 0 | 4.0 (4.5) | 0 | 12.2 / 22.2 |
| large-area | ok | 100 % | 11.8 / 24.5 | 0.71 / 1.61 | 2.0 / 0.20 | 32.5 / 13.94 (reacquired) | 3.6 | 2.8 % | 0.3 % | 0 / 0 | 10.1 (3.6), 25.3 (24.5) | 0 | 12.5 / 24.0 |
| fast-turn | ok | 100 % | 2.2 / 9.2 | 0.26 / 0.48 | 1.1 / 0.25 | 5.0 / 1.12 (lost) | 3.1 | 4.7 % | 2.8 % | 1 / 1 (0.1 s) | 2.1 (2.6) | 0 | 11.5 / 20.7 |
| occlusion | ok | 96 % | 2.2 / 5.3 | 0.27 / 0.53 | 1.2 / 0.19 | 5.0 / 1.19 (lost) | 2.9 | 1.5 % | 2.4 % | 1 / 1 (0.8 s) | 5.6 (5.3) | 0 | 11.7 / 22.0 |
| twin-walls | **FAIL** | 100 % | 34.3 / 59.2 | 4.22 / 7.70 | 4.1 / 0.60 | 21.4 / 5.16 (reacquired) | 59.1 | 5.2 % | 11.5 % | 0 / 0 | 59.4 (59.1) | 49 | 12.2 / 21.9 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 |
| moved-marker | ok | 100 % | 0.9 / 1.8 | 0.13 / 0.23 | 0.4 / 0.10 | 11.0 / 2.19 (reacquired) | 0.5 | 0.2 % | 0.2 % | 0 / 0 | 1.2 (0.5) | 87 | 12.0 / 21.2 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 2.2 / 3.3 | 0.30 | — | 64 | 83.8 | 130 | 596 | 184 | 126 | initialized 1, imu-synced 1, marker-reacquired 1 |
| walk-3m | 7.6 / 27.5 | 0.93 | 0.6 | 67 | 162.6 | 148 | 1231 | 497 | 260 | initialized 1, imu-synced 1, marker-reacquired 2, lost 1, relocalized 1, loop-closed 1 |
| pure-rotation | 2.3 / 8.2 | 0.16 | 1.7, 4.0 | 94 | 30.8 | 133 | 176 | 31 | 37 | initialized 1, imu-synced 1, inertial-bridge 12, lost 2, relocalized 2, drifting-map-dropped 1, marker-reacquired 1 |
| floor-only | 2.7 / 3.9 | 0.80 | — | 74 | 87.7 | 114 | 621 | 192 | 131 | initialized 1, imu-synced 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 700 | 17.4 | 80 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 5.7 / 9.7 | 0.58 | 0.5 | 79 | 73.8 | 144 | 629 | 172 | 133 | initialized 1, imu-synced 1, inertial-bridge 7, lost 1, relocalized 1, marker-reacquired 1 |
| dynamic-object | 2.2 / 3.8 | 0.82 | — | 78 | 51.5 | 134 | 630 | 191 | 133 | initialized 1, imu-synced 1, marker-reacquired 1 |
| interruption | 2.3 / 3.6 | 0.30 | — | 78 | 49.0 | 160 | 570 | 162 | 120 | initialized 1, imu-synced 1, frame-gap 1, marker-reacquired 1 |
| repeated-frames | 3.7 / 5.6 | 0.51 | — | 77 | 61.8 | 134 | 600 | 171 | 127 | initialized 1, imu-synced 1, marker-reacquired 1 |
| room-loop | 3.1 / 4.7 | 0.89 | — | 73 | 48.6 | 171 | 1175 | 438 | 248 | initialized 1, imu-synced 1, marker-reacquired 1 |
| large-area | 12.7 / 24.5 | 0.71 | — | 70 | 63.0 | 183 | 1623 | 600 | 342 | initialized 1, imu-synced 1, marker-reacquired 2 |
| fast-turn | 2.8 / 9.2 | 0.34 | 0.1 | 78 | 52.4 | 157 | 605 | 160 | 128 | initialized 1, imu-synced 1, inertial-bridge 7, lost 1, relocalized 3, marker-reacquired 1 |
| occlusion | 2.7 / 5.3 | 0.34 | 0.8 | 78 | 62.1 | 147 | 609 | 170 | 128 | initialized 1, imu-synced 1, inertial-bridge 9, lost 1, relocalized 1, marker-reacquired 1 |
| twin-walls | 38.1 / 59.2 | 5.09 | — | 70 | 83.8 | 147 | 1171 | 384 | 247 | initialized 1, imu-synced 1, marker-reacquired 1, marker-conflict 49 |
| wrong-marker | — / — | — | — | 6615 | 0.3 | 138 | 0 | 0 | 0 | — |
| moved-marker | 1.1 / 1.6 | 0.13 | — | 75 | 56.5 | 120 | 603 | 185 | 127 | initialized 1, imu-synced 1, marker-conflict 87, marker-reacquired 1 |

- twin-walls: 130 poses with error > 0.5 m (fabricated pose); 49 unexpected marker conflicts; ATE max 59 cm > 50 cm
