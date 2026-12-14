# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-14T04:48:57.352Z, label drift-model, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.23 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.3 | 0.6 % | 0.1 % | 0 / 0 | 0.9 (0.3) | 0 | 14.5 / 29.8 | 23, 25.36 / 74.77 / 75.57 |
| walk-3m | ok | 98 % | 2.3 / 4.0 | 0.31 / 0.47 | 0.4 / 0.09 | 27.9 / 6.73 (reacquired) | 3.8 | 0.2 % | 0.6 % | 1 / 1 (0.6 s) | 3.6 (3.8), 1.8 (0.5) | 0 | 14.6 / 24.2 | 66, 6.59 / 12.13 / 41.18 |
| pure-rotation | ok | 57 % | 0.9 / 3.7 | 0.19 / 0.57 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.3 s) | — | 0 | 11.7 / 18.6 | 2, 1.05 / 1.10 / 1.10 |
| floor-only | ok | 100 % | 0.7 / 1.8 | 0.16 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 1.0 | 0.1 % | 0.4 % | 0 / 0 | 1.3 (1.0) | 0 | 13.8 / 23.3 | 23, 7.25 / 26.63 / 30.66 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 4.4 | 0, — / — / — |
| motion-blur | ok | 95 % | 4.2 / 11.1 | 0.31 / 0.88 | 1.6 / 0.23 | 4.8 / 1.18 (lost) | 1.3 | 0.0 % | 1.1 % | 1 / 1 (0.9 s) | 1.3 (0.5) | 0 | 12.9 / 18.4 | 11, 5.32 / 13.16 / 13.16 |
| dynamic-object | ok | 100 % | 0.9 / 1.9 | 0.32 / 0.50 | 0.5 / 0.13 | 11.0 / 2.19 (reacquired) | 1.9 | 2.1 % | 0.8 % | 0 / 0 | 2.3 (1.9) | 0 | 13.7 / 19.6 | 23, 3.98 / 10.49 / 12.94 |
| interruption | ok | 100 % | 3.6 / 17.6 | 0.36 / 0.98 | 1.7 / 0.28 | 11.0 / 2.19 (reacquired) | 0.2 | 21.2 % | 0.1 % | 0 / 0 | 0.9 (0.2) | 0 | 12.6 / 17.0 | 9, 5.14 / 10.38 / 10.38 |
| repeated-frames | ok | 100 % | 1.3 / 2.5 | 0.30 / 0.57 | 0.6 / 0.20 | 11.0 / 2.19 (reacquired) | 1.4 | 0.3 % | 0.7 % | 0 / 0 | 0.7 (1.4) | 0 | 13.3 / 20.8 | 24, 4.67 / 9.78 / 11.63 |
| room-loop | ok | 100 % | 5.4 / 12.5 | 1.27 / 2.49 | 1.1 / 0.19 | 27.6 / 10.63 (reacquired) | 3.2 | 2.3 % | 0.3 % | 0 / 0 | 2.9 (3.2) | 0 | 14.3 / 23.3 | 93, 5.04 / 11.19 / 23.58 |
| room-scan | ok | 100 % | 2.3 / 5.1 | 0.31 / 0.46 | 0.5 / 0.07 | 53.1 / 10.77 (reacquired) | 1.0 | 0.1 % | 0.1 % | 0 / 0 | 1.3 (1.0) | 0 | 13.5 / 23.9 | 101, 5.43 / 10.01 / 11.12 |
| large-area | ok | 100 % | 6.2 / 10.5 | 0.77 / 1.61 | 1.2 / 0.17 | 32.5 / 13.94 (reacquired) | 8.4 | 0.8 % | 0.6 % | 0 / 0 | 12.3 (8.4), 10.5 (10.5) | 0 | 14.2 / 22.0 | 153, 4.41 / 7.81 / 11.10 |
| fast-turn | ok | 96 % | 2.2 / 7.1 | 0.27 / 0.71 | 1.2 / 0.22 | 4.7 / 1.12 (lost) | 0.8 | 0.4 % | 0.8 % | 2 / 2 (0.4 s) | 1.7 (0.8) | 0 | 12.5 / 17.7 | 11, 6.96 / 12.92 / 12.92 |
| occlusion | ok | 93 % | 2.7 / 6.6 | 0.28 / 0.71 | 1.3 / 0.22 | 4.5 / 1.13 (lost) | 0.9 | 0.1 % | 0.8 % | 1 / 1 (1.2 s) | 5.7 (6.3) | 0 | 12.1 / 18.1 | 10, 6.12 / 12.11 / 12.11 |
| twin-walls | ok | 100 % | 20.3 / 32.2 | 1.58 / 2.72 | 3.2 / 0.26 | 21.4 / 5.16 (reacquired) | 25.5 | 9.9 % | 4.9 % | 0 / 0 | 25.4 (25.5) | 0 | 13.8 / 23.1 | 44, 7.94 / 13.48 / 15.92 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.26 | 0.5 / 0.11 | 11.0 / 2.19 (reacquired) | 0.8 | 1.2 % | 0.4 % | 0 / 0 | 1.1 (0.8) | 87 | 13.5 / 18.2 | 10, 5.73 / 17.27 / 17.27 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.11 | — | 58 | 97.1 | 127 | 588 | 183 | 124 | initialized 1, marker-reacquired 1 |
| walk-3m | 2.5 / 3.8 | 0.34 | 0.6 | 64 | 61.5 | 137 | 1195 | 482 | 252 | initialized 1, marker-reacquired 2, lost 1, relocalized 1 |
| pure-rotation | 1.0 / 3.0 | 0.12 | 2.0, 4.7 | 97 | 28.0 | 139 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.18 | — | 67 | 45.4 | 120 | 608 | 193 | 128 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 676 | 6.0 | 119 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 5.4 / 11.1 | 0.41 | 0.9 | 80 | 29.0 | 130 | 517 | 134 | 109 | initialized 1, lost 1, relocalized 2, loop-rejected 1, loop-closed 1, marker-reacquired 1 |
| dynamic-object | 1.0 / 1.9 | 0.43 | — | 71 | 45.1 | 136 | 609 | 178 | 128 | initialized 1, marker-reacquired 1 |
| interruption | 4.7 / 17.6 | 0.51 | — | 80 | 25.3 | 150 | 511 | 126 | 108 | initialized 1, frame-gap 1, relocalized 2, loop-rejected 2, marker-reacquired 1 |
| repeated-frames | 1.6 / 2.5 | 0.36 | — | 72 | 28.3 | 140 | 600 | 170 | 127 | initialized 1, marker-reacquired 1 |
| room-loop | 6.2 / 12.5 | 1.58 | — | 64 | 44.2 | 171 | 1179 | 443 | 249 | initialized 1, loop-rejected 2, loop-closed 1, marker-reacquired 1 |
| room-scan | 2.4 / 5.1 | 0.33 | — | 68 | 48.3 | 151 | 1437 | 600 | 303 | initialized 1, loop-rejected 4, loop-closed 1, marker-reacquired 1 |
| large-area | 6.7 / 10.5 | 0.84 | — | 66 | 40.6 | 175 | 1421 | 600 | 300 | initialized 1, marker-reacquired 2 |
| fast-turn | 2.8 / 7.1 | 0.35 | 0.5, 0.3 | 94 | 25.8 | 145 | 516 | 133 | 109 | initialized 1, lost 2, relocalized 5, loop-closed 1, marker-reacquired 1 |
| occlusion | 3.5 / 6.6 | 0.36 | 1.2 | 98 | 25.4 | 129 | 522 | 126 | 110 | initialized 1, lost 1, relocalized 2, loop-rejected 1, marker-reacquired 1 |
| twin-walls | 23.9 / 32.2 | 2.09 | — | 68 | 37.0 | 132 | 1120 | 377 | 236 | initialized 1, loop-rejected 2, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 6851 | 0.4 | 129 | 0 | 0 | 0 | — |
| moved-marker | 0.8 / 1.4 | 0.11 | — | 73 | 29.1 | 127 | 599 | 179 | 126 | initialized 1, marker-conflict 87, marker-reacquired 1 |

Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):

| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |
|---|---|---|---|---|---|---|
| walk-1m | 0 | 0 | — | — | — | 0 |
| walk-3m | 0 | 0 | — | — | — | 0 |
| pure-rotation | 0 | 0 | — | — | — | 0 |
| floor-only | 0 | 0 | — | — | — | 0 |
| low-texture | 0 | 0 | — | — | — | 0 |
| motion-blur | 1 | 0 | 14.5 / 1.8 / 47 | 7.2 / 0.73 | 6.8→0.3 | 1 |
| dynamic-object | 0 | 0 | — | — | — | 0 |
| interruption | 0 | 0 | — | — | — | 2 |
| repeated-frames | 0 | 0 | — | — | — | 0 |
| room-loop | 1 | 0 | 29.4 / 9.9 / 73 | 12.7 / 2.16 | 12.5→3.3 | 2 |
| room-scan | 1 | 0 | 54.4 / 10.8 / 34 | 6.5 / 0.46 | 5.1→1.7 | 4 |
| large-area | 0 | 0 | — | — | — | 0 |
| fast-turn | 1 | 0 | 14.6 / 1.7 / 50 | 6.0 / 0.67 | 6.8→0.2 | 0 |
| occlusion | 0 | 0 | — | — | — | 1 |
| twin-walls | 0 | 0 | — | — | — | 2 |
| wrong-marker | 0 | 0 | — | — | — | 0 |
| moved-marker | 0 | 0 | — | — | — | 0 |

