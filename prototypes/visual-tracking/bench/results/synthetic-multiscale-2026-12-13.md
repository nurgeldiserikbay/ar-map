# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-13T13:36:40.288Z, label multiscale, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.23 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.3 | 0.6 % | 0.1 % | 0 / 0 | 0.9 (0.3) | 0 | 19.4 / 41.1 | 23, 21.27 / 85.57 / 100.17 |
| walk-3m | ok | 99 % | 2.3 / 4.0 | 0.32 / 0.47 | 0.5 / 0.10 | 27.9 / 6.73 (reacquired) | 3.8 | 0.2 % | 0.6 % | 2 / 2 (0.1 s) | 3.6 (3.8), 2.8 (1.7) | 0 | 19.6 / 31.8 | 64, 7.78 / 19.92 / 51.02 |
| pure-rotation | ok | 61 % | 1.2 / 4.6 | 0.20 / 0.58 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.0 s) | — | 0 | 18.5 / 70.4 | 2, 1.57 / 1.70 / 1.70 |
| floor-only | ok | 100 % | 0.7 / 1.8 | 0.16 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 1.0 | 0.1 % | 0.4 % | 0 / 0 | 1.3 (1.0) | 0 | 17.4 / 27.9 | 23, 8.09 / 33.53 / 67.83 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.3 / 5.7 | 0, — / — / — |
| motion-blur | ok | 95 % | 2.6 / 5.8 | 0.24 / 0.57 | 1.1 / 0.17 | 4.8 / 1.18 (lost) | 1.3 | 0.0 % | 1.1 % | 1 / 1 (0.9 s) | 5.4 (5.0) | 0 | 18.7 / 32.1 | 11, 9.71 / 14.56 / 14.56 |
| dynamic-object | ok | 100 % | 0.9 / 1.9 | 0.32 / 0.50 | 0.5 / 0.13 | 11.0 / 2.19 (reacquired) | 1.9 | 2.1 % | 0.8 % | 0 / 0 | 2.3 (1.9) | 0 | 20.2 / 32.3 | 23, 6.97 / 15.92 / 17.49 |
| interruption | ok | 99 % | 1.9 / 11.0 | 0.20 / 0.38 | 1.0 / 0.16 | 4.0 / 1.04 (lost) | 0.8 | 0.1 % | 0.8 % | 1 / 1 (0.1 s) | 10.5 (10.6) | 0 | 19.2 / 29.6 | 9, 12.14 / 14.95 / 14.95 |
| repeated-frames | ok | 100 % | 1.3 / 2.5 | 0.30 / 0.57 | 0.6 / 0.20 | 11.0 / 2.19 (reacquired) | 1.4 | 0.3 % | 0.7 % | 0 / 0 | 0.7 (1.4) | 0 | 17.6 / 31.2 | 24, 6.55 / 17.17 / 17.44 |
| room-loop | ok | 100 % | 5.4 / 12.5 | 1.27 / 2.49 | 1.1 / 0.19 | 27.6 / 10.63 (reacquired) | 3.2 | 2.3 % | 0.3 % | 0 / 0 | 2.9 (3.2) | 0 | 21.2 / 37.1 | 93, 7.71 / 15.46 / 32.36 |
| large-area | ok | 100 % | 6.2 / 10.5 | 0.77 / 1.61 | 1.2 / 0.17 | 32.5 / 13.94 (reacquired) | 8.4 | 0.8 % | 0.6 % | 0 / 0 | 12.3 (8.4), 10.5 (10.5) | 0 | 21.6 / 34.0 | 153, 6.23 / 12.02 / 17.42 |
| fast-turn | ok | 97 % | 1.8 / 10.4 | 0.19 / 0.35 | 1.1 / 0.20 | 4.7 / 1.12 (lost) | 0.8 | 0.4 % | 0.8 % | 1 / 1 (0.6 s) | 1.2 (0.4) | 0 | 15.0 / 28.9 | 11, 5.80 / 16.75 / 16.75 |
| occlusion | ok | 93 % | 1.4 / 7.4 | 0.17 / 0.31 | 0.9 / 0.17 | 4.5 / 1.13 (lost) | 0.9 | 0.1 % | 0.8 % | 1 / 1 (1.2 s) | 1.5 (1.0) | 0 | 14.8 / 25.4 | 15, 3.52 / 14.54 / 14.54 |
| twin-walls | ok | 100 % | 20.3 / 32.2 | 1.58 / 2.72 | 3.2 / 0.26 | 21.4 / 5.16 (reacquired) | 25.5 | 9.9 % | 4.9 % | 0 / 0 | 25.4 (25.5) | 0 | 15.9 / 27.8 | 44, 9.38 / 17.47 / 23.57 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.2 / 0.3 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.26 | 0.5 / 0.11 | 11.0 / 2.19 (reacquired) | 0.8 | 1.2 % | 0.4 % | 0 / 0 | 1.1 (0.8) | 87 | 16.8 / 28.9 | 10, 12.01 / 23.18 / 23.18 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.11 | — | 44 | 118.6 | 132 | 588 | 183 | 124 | initialized 1, marker-reacquired 1 |
| walk-3m | 2.5 / 3.8 | 0.35 | 0.2, 0.1 | 49 | 167.7 | 134 | 1183 | 479 | 250 | initialized 1, marker-reacquired 2, lost 2, relocalized 3, loop-closed 1 |
| pure-rotation | 1.6 / 4.6 | 0.16 | 2.0, 4.1 | 41 | 102.2 | 131 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 3, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.18 | — | 53 | 85.3 | 130 | 608 | 193 | 128 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 516 | 11.5 | 94 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 3.4 / 5.8 | 0.30 | 0.9 | 52 | 77.5 | 144 | 562 | 134 | 119 | initialized 1, lost 1, relocalized 1, loop-rejected 1, loop-closed 1, marker-reacquired 1 |
| dynamic-object | 1.0 / 1.9 | 0.43 | — | 49 | 48.1 | 140 | 609 | 178 | 128 | initialized 1, marker-reacquired 1 |
| interruption | 2.4 / 11.0 | 0.23 | 0.1 | 51 | 89.7 | 144 | 542 | 124 | 114 | initialized 1, frame-gap 1, lost 1, relocalized 2, loop-closed 1, marker-reacquired 1 |
| repeated-frames | 1.6 / 2.5 | 0.36 | — | 53 | 49.2 | 139 | 600 | 170 | 127 | initialized 1, marker-reacquired 1 |
| room-loop | 6.2 / 12.5 | 1.58 | — | 45 | 71.0 | 144 | 1179 | 443 | 249 | initialized 1, loop-rejected 2, loop-closed 1, marker-reacquired 1 |
| large-area | 6.7 / 10.5 | 0.84 | — | 46 | 62.1 | 162 | 1421 | 600 | 300 | initialized 1, marker-reacquired 2 |
| fast-turn | 2.2 / 10.4 | 0.22 | 0.6 | 65 | 80.7 | 140 | 505 | 128 | 107 | initialized 1, lost 1, relocalized 5, loop-closed 1, marker-reacquired 1 |
| occlusion | 1.7 / 7.4 | 0.20 | 1.2 | 64 | 56.8 | 134 | 600 | 176 | 127 | initialized 1, lost 1, relocalized 2, loop-closed 1, marker-reacquired 1 |
| twin-walls | 23.9 / 32.2 | 2.09 | — | 57 | 45.2 | 145 | 1120 | 377 | 236 | initialized 1, loop-rejected 2, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 5142 | 0.3 | 163 | 0 | 0 | 0 | — |
| moved-marker | 0.8 / 1.4 | 0.11 | — | 55 | 48.2 | 129 | 599 | 179 | 126 | initialized 1, marker-conflict 87, marker-reacquired 1 |

Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):

| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |
|---|---|---|---|---|---|---|
| walk-1m | 0 | 0 | — | — | — | 0 |
| walk-3m | 1 | 0 | 33.3 / 6.9 / 35 | 1.4 / 0.21 | 1.3→2.3 | 0 |
| pure-rotation | 0 | 0 | — | — | — | 0 |
| floor-only | 0 | 0 | — | — | — | 0 |
| low-texture | 0 | 0 | — | — | — | 0 |
| motion-blur | 1 | 0 | 14.5 / 1.7 / 46 | 3.5 / 0.48 | 3.4→0.6 | 1 |
| dynamic-object | 0 | 0 | — | — | — | 0 |
| interruption | 1 | 0 | 14.7 / 2.0 / 39 | 2.9 / 0.30 | 3.3→1.7 | 0 |
| repeated-frames | 0 | 0 | — | — | — | 0 |
| room-loop | 1 | 0 | 29.4 / 9.9 / 73 | 12.7 / 2.16 | 12.5→3.3 | 2 |
| large-area | 0 | 0 | — | — | — | 0 |
| fast-turn | 1 | 0 | 14.6 / 1.7 / 49 | 3.2 / 0.46 | 3.2→0.3 | 0 |
| occlusion | 1 | 0 | 14.7 / 2.1 / 38 | 2.1 / 0.45 | 1.5→1.2 | 0 |
| twin-walls | 0 | 0 | — | — | — | 2 |
| wrong-marker | 0 | 0 | — | — | — | 0 |
| moved-marker | 0 | 0 | — | — | — | 0 |

