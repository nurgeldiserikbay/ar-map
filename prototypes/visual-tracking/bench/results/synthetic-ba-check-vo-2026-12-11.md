# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-11T19:51:28.122Z, label ba-check-vo, local BA TS, checked against C++/WASM, IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.23 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.3 | 0.6 % | 0.1 % | 0 / 0 | 0.9 (0.3) | 0 | 13.6 / 37.4 | 23, 17.87 / 83.09 / 118.66 |
| walk-3m | ok | 98 % | 2.3 / 4.0 | 0.31 / 0.47 | 0.4 / 0.09 | 27.9 / 6.73 (reacquired) | 3.8 | 0.2 % | 0.6 % | 1 / 1 (0.6 s) | 3.6 (3.8), 1.8 (0.5) | 0 | 13.6 / 26.0 | 66, 6.57 / 24.40 / 34.32 |
| pure-rotation | ok | 57 % | 0.9 / 3.7 | 0.19 / 0.57 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.3 s) | — | 0 | 10.5 / 17.5 | 2, 4.08 / 8.01 / 8.01 |
| floor-only | ok | 100 % | 0.7 / 1.8 | 0.16 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 1.0 | 0.1 % | 0.4 % | 0 / 0 | 1.3 (1.0) | 0 | 12.5 / 20.1 | 23, 7.72 / 25.92 / 44.41 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 5.1 | 0, — / — / — |
| motion-blur | ok | 95 % | 4.3 / 12.9 | 0.31 / 0.88 | 1.6 / 0.22 | 4.8 / 1.18 (lost) | 1.3 | 0.0 % | 1.1 % | 1 / 1 (0.9 s) | 1.2 (0.4) | 0 | 12.2 / 21.0 | 11, 5.96 / 15.06 / 15.06 |
| dynamic-object | ok | 100 % | 0.9 / 1.9 | 0.32 / 0.50 | 0.5 / 0.13 | 11.0 / 2.19 (reacquired) | 1.9 | 2.1 % | 0.8 % | 0 / 0 | 2.3 (1.9) | 0 | 12.9 / 20.5 | 23, 6.30 / 10.88 / 11.33 |
| interruption | ok | 100 % | 3.6 / 17.6 | 0.36 / 0.98 | 1.7 / 0.28 | 11.0 / 2.19 (reacquired) | 0.2 | 21.2 % | 0.1 % | 0 / 0 | 0.9 (0.2) | 0 | 12.4 / 19.3 | 9, 4.00 / 11.09 / 11.09 |
| repeated-frames | ok | 100 % | 1.3 / 2.5 | 0.30 / 0.57 | 0.6 / 0.20 | 11.0 / 2.19 (reacquired) | 1.4 | 0.3 % | 0.7 % | 0 / 0 | 0.7 (1.4) | 0 | 12.8 / 20.9 | 24, 5.29 / 9.91 / 11.04 |
| room-loop | ok | 100 % | 6.4 / 12.5 | 1.41 / 2.49 | 1.0 / 0.18 | 27.6 / 10.63 (reacquired) | 12.2 | 0.7 % | 1.1 % | 0 / 0 | 11.8 (12.2) | 0 | 13.4 / 22.7 | 96, 6.13 / 11.98 / 13.47 |
| large-area | ok | 100 % | 6.2 / 10.5 | 0.77 / 1.61 | 1.2 / 0.17 | 32.5 / 13.94 (reacquired) | 8.4 | 0.8 % | 0.6 % | 0 / 0 | 12.3 (8.4), 10.5 (10.5) | 0 | 14.5 / 23.9 | 153, 4.75 / 9.27 / 10.84 |
| fast-turn | ok | 96 % | 2.2 / 7.1 | 0.27 / 0.71 | 1.2 / 0.21 | 4.7 / 1.12 (lost) | 0.8 | 0.4 % | 0.8 % | 2 / 2 (0.4 s) | 1.6 (0.7) | 0 | 12.0 / 22.1 | 11, 4.50 / 13.02 / 13.02 |
| occlusion | ok | 93 % | 2.7 / 6.6 | 0.28 / 0.71 | 1.3 / 0.22 | 4.5 / 1.13 (lost) | 0.9 | 0.1 % | 0.8 % | 1 / 1 (1.2 s) | 5.7 (6.3) | 0 | 11.1 / 20.0 | 10, 7.72 / 16.63 / 16.63 |
| twin-walls | ok | 100 % | 20.3 / 32.2 | 1.58 / 2.72 | 3.2 / 0.26 | 21.4 / 5.16 (reacquired) | 25.5 | 9.9 % | 4.9 % | 0 / 0 | 25.4 (25.5) | 0 | 13.8 / 23.9 | 44, 8.95 / 15.70 / 17.83 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.2 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.26 | 0.5 / 0.11 | 11.0 / 2.19 (reacquired) | 0.8 | 1.2 % | 0.4 % | 0 / 0 | 1.1 (0.8) | 87 | 12.7 / 18.0 | 10, 5.98 / 15.04 / 15.04 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.11 | — | 58 | 127.7 | 119 | 588 | 183 | 124 | initialized 1, marker-reacquired 1 |
| walk-3m | 2.5 / 3.8 | 0.34 | 0.6 | 67 | 50.3 | 134 | 1195 | 482 | 252 | initialized 1, marker-reacquired 2, lost 1, relocalized 1 |
| pure-rotation | 1.0 / 3.0 | 0.12 | 2.0, 4.7 | 103 | 41.6 | 143 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.18 | — | 75 | 59.1 | 114 | 608 | 193 | 128 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 560 | 8.1 | 102 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 5.5 / 12.9 | 0.42 | 0.9 | 83 | 31.8 | 144 | 517 | 133 | 109 | initialized 1, lost 1, relocalized 2, marker-reacquired 1 |
| dynamic-object | 1.0 / 1.9 | 0.43 | — | 76 | 26.8 | 140 | 609 | 178 | 128 | initialized 1, marker-reacquired 1 |
| interruption | 4.7 / 17.6 | 0.51 | — | 81 | 30.8 | 128 | 511 | 126 | 108 | initialized 1, frame-gap 1, relocalized 2, marker-reacquired 1 |
| repeated-frames | 1.6 / 2.5 | 0.36 | — | 76 | 26.4 | 137 | 600 | 170 | 127 | initialized 1, marker-reacquired 1 |
| room-loop | 7.3 / 12.5 | 1.77 | — | 70 | 35.3 | 152 | 1176 | 443 | 248 | initialized 1, marker-reacquired 1 |
| large-area | 6.7 / 10.5 | 0.84 | — | 64 | 48.1 | 151 | 1421 | 600 | 300 | initialized 1, marker-reacquired 2 |
| fast-turn | 2.8 / 7.1 | 0.35 | 0.5, 0.3 | 91 | 38.1 | 139 | 517 | 135 | 109 | initialized 1, lost 2, relocalized 5, marker-reacquired 1 |
| occlusion | 3.5 / 6.6 | 0.36 | 1.2 | 101 | 34.1 | 140 | 522 | 126 | 110 | initialized 1, lost 1, relocalized 2, marker-reacquired 1 |
| twin-walls | 23.9 / 32.2 | 2.09 | — | 68 | 42.3 | 137 | 1120 | 377 | 236 | initialized 1, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 6144 | 0.3 | 130 | 0 | 0 | 0 | — |
| moved-marker | 0.8 / 1.4 | 0.11 | — | 78 | 30.6 | 139 | 599 | 179 | 126 | initialized 1, marker-conflict 87, marker-reacquired 1 |

TS ↔ C++/WASM local BA on the same 505 windows: max pose difference 1.07e-11 m (camera centre) / 3.98e-12 (largest rotation-matrix entry), max point difference 7.27e-10 m, max relative cost difference 2.85e-13, different iteration count 2, different outlier count 0; total time TS 3354 ms, WASM 436 ms.

