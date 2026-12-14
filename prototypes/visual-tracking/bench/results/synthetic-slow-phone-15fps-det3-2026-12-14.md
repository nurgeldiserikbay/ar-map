# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-14T14:01:29.852Z, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU off, 15 fps, marker detection every 3 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 1.0 / 2.7 | 0.11 / 0.40 | 0.6 / 0.14 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 0 / 0 | 1.9 (1.0) | 0 | 15.0 / 38.2 | 30, 8.49 / 37.21 / 56.51 |
| walk-3m | ok | 99 % | 2.2 / 10.4 | 0.29 / 0.68 | 0.7 / 0.15 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 1 / 1 (0.5 s) | 7.2 (5.9), 3.7 (2.9) | 0 | 17.2 / 32.1 | 68, 5.65 / 13.11 / 39.95 |
| pure-rotation | ok | 55 % | 1.2 / 3.6 | 0.30 / 0.55 | 0.9 / 0.26 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 2 / 2 (3.5 s) | — | 0 | 12.7 / 21.9 | 5, 8.94 / 29.29 / 29.29 |
| floor-only | ok | 100 % | 2.4 / 4.2 | 0.37 / 0.69 | 0.9 / 0.19 | 0.1 / 0.02 (reacquired) | 0.2 | — | — | 0 / 0 | 1.6 (1.5) | 0 | 14.4 / 25.6 | 26, 4.82 / 8.77 / 14.69 |
| low-texture | ok | 39 % | 1.9 / 8.5 | 0.43 / 1.28 | 2.2 / 0.77 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 4.8 | 0, — / — / — |
| motion-blur | ok | 95 % | 1.6 / 5.4 | 0.22 / 0.56 | 0.9 / 0.19 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 1 / 1 (0.9 s) | 1.9 (1.0) | 0 | 14.6 / 24.5 | 24, 3.55 / 8.09 / 9.85 |
| dynamic-object | ok | 100 % | 1.0 / 2.6 | 0.13 / 0.38 | 0.6 / 0.14 | 0.1 / 0.02 (reacquired) | 0.2 | — | — | 0 / 0 | 1.4 (0.4) | 0 | 15.1 / 27.7 | 30, 4.69 / 12.66 / 13.05 |
| interruption | ok | 100 % | 2.7 / 5.6 | 0.33 / 0.81 | 1.1 / 0.21 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 0 / 0 | 2.6 (1.0) | 0 | 14.2 / 20.8 | 17, 3.77 / 7.60 / 7.60 |
| repeated-frames | ok | 100 % | 3.1 / 6.1 | 0.58 / 1.04 | 1.3 / 0.35 | 0.1 / 0.02 (reacquired) | 0.2 | — | — | 0 / 0 | 3.0 (2.7) | 0 | 15.3 / 30.4 | 26, 4.44 / 11.56 / 15.30 |
| room-loop | ok | 100 % | 6.8 / 14.4 | 1.60 / 3.02 | 1.4 / 0.24 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 0 / 0 | 5.4 (4.9) | 0 | 17.9 / 39.3 | 94, 5.73 / 11.68 / 13.69 |
| room-scan | ok | 100 % | 3.7 / 9.9 | 0.22 / 0.52 | 1.1 / 0.12 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 0 / 0 | 7.8 (6.8) | 0 | 15.3 / 34.7 | 100, 5.07 / 10.34 / 14.09 |
| large-area | ok | 100 % | 7.8 / 14.8 | 0.35 / 1.48 | 1.7 / 0.18 | 0.1 / 0.02 (reacquired) | 0.3 | — | — | 0 / 0 | 9.4 (5.2), 15.9 (14.8) | 0 | 19.5 / 40.8 | 149, 5.23 / 13.68 / 34.47 |
| street | **FAIL** | 54 % | 11.2 / 36.3 | 0.55 / 1.33 | 2.3 / 0.18 | 0.1 / 0.01 (reacquired) | 0.1 | — | — | 1 / 1 (21.3 s) | — | 0 | 13.6 / 30.1 | 107, 4.62 / 10.77 / 24.55 |
| fast-turn | ok | 96 % | 1.0 / 2.9 | 0.18 / 0.46 | 0.8 / 0.18 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 2 / 2 (0.4 s) | 1.6 (0.6) | 0 | 15.1 / 28.0 | 23, 4.18 / 12.92 / 15.04 |
| occlusion | ok | 93 % | 1.3 / 3.8 | 0.21 / 0.56 | 0.9 / 0.19 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 1 / 1 (1.2 s) | 0.4 (0.9) | 0 | 14.5 / 24.9 | 23, 3.49 / 11.56 / 13.73 |
| twin-walls | ok | 100 % | 11.2 / 17.8 | 0.62 / 1.31 | 2.6 / 0.24 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 0 / 0 | 8.0 (7.3) | 0 | 15.1 / 25.8 | 52, 6.54 / 12.68 / 15.87 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 1.1 / 2.6 | 0.19 / 0.43 | 0.6 / 0.13 | 0.1 / 0.02 (reacquired) | 0.1 | — | — | 0 / 0 | 0.6 (0.8) | 23 | 14.7 / 22.8 | 26, 4.89 / 9.58 / 10.15 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 1.0 / 2.5 | 0.09 | — | 54 | 80.9 | 123 | 595 | 160 | 126 | initialized 1, marker-reacquired 1 |
| walk-3m | 2.2 / 5.9 | 0.28 | 0.5 | 51 | 67.3 | 127 | 1171 | 410 | 247 | initialized 1, marker-reacquired 2, lost 1, relocalized 1, loop-closed 1 |
| pure-rotation | 1.5 / 3.6 | 0.32 | 2.0, 4.9 | 87 | 42.8 | 148 | 173 | 26 | 36 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 2.6 / 4.2 | 0.40 | — | 63 | 40.2 | 118 | 598 | 166 | 126 | initialized 1, marker-reacquired 1, loop-rejected 1 |
| low-texture | — / — | — | 11.1 | 632 | 7.0 | 108 | 26 | 17 | 5 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 1.7 / 5.4 | 0.22 | 0.9 | 66 | 35.3 | 129 | 617 | 150 | 130 | initialized 1, lost 1, relocalized 2, loop-closed 1, marker-reacquired 1 |
| dynamic-object | 1.1 / 2.4 | 0.11 | — | 61 | 46.5 | 117 | 610 | 153 | 129 | initialized 1, marker-reacquired 1 |
| interruption | 3.0 / 5.6 | 0.36 | — | 69 | 43.5 | 131 | 539 | 108 | 114 | initialized 1, frame-gap 1, relocalized 1, loop-rejected 1, loop-closed 1, marker-reacquired 1 |
| repeated-frames | 3.3 / 6.1 | 0.64 | — | 59 | 41.5 | 133 | 629 | 149 | 133 | initialized 1, marker-reacquired 1 |
| room-loop | 7.1 / 14.4 | 1.75 | — | 48 | 62.1 | 149 | 1185 | 367 | 250 | initialized 1, loop-closed 2, marker-reacquired 1 |
| room-scan | 3.6 / 9.4 | 0.20 | — | 55 | 58.7 | 138 | 1485 | 590 | 313 | initialized 1, loop-rejected 4, loop-closed 3, marker-reacquired 1 |
| large-area | 8.1 / 14.8 | 0.28 | — | 45 | 66.1 | 168 | 1433 | 522 | 302 | initialized 1, marker-reacquired 2, loop-rejected 2 |
| street | 11.9 / 36.3 | 0.60 | 21.3 | 75 | 47.5 | 170 | 720 | 261 | 152 | initialized 1, lost 1, relocalized 1, drifting-map-dropped 1, marker-reacquired 1 |
| fast-turn | 1.1 / 2.9 | 0.18 | 0.5, 0.3 | 61 | 41.2 | 130 | 606 | 134 | 128 | initialized 1, lost 2, relocalized 7, loop-closed 1, marker-reacquired 1 |
| occlusion | 1.4 / 3.8 | 0.21 | 1.2 | 67 | 36.1 | 134 | 607 | 146 | 128 | initialized 1, lost 1, relocalized 2, loop-closed 1, marker-reacquired 1 |
| twin-walls | 11.9 / 17.8 | 0.60 | — | 61 | 41.6 | 130 | 1096 | 306 | 231 | initialized 1, loop-rejected 1, loop-closed 1, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 6130 | 0.3 | 129 | 0 | 0 | 0 | — |
| moved-marker | 1.1 / 2.5 | 0.18 | — | 64 | 36.9 | 126 | 597 | 160 | 126 | initialized 1, marker-conflict 23, marker-reacquired 1, loop-closed 1 |

Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):

| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |
|---|---|---|---|---|---|---|
| walk-1m | 0 | 0 | — | — | — | 0 |
| walk-3m | 1 | 0 | 36.7 / 8.9 / 74 | 1.2 / 0.29 | 1.5→0.2 | 0 |
| pure-rotation | 0 | 0 | — | — | — | 0 |
| floor-only | 0 | 0 | — | — | — | 1 |
| low-texture | 0 | 0 | — | — | — | 0 |
| motion-blur | 1 | 0 | 14.9 / 2.9 / 52 | 1.7 / 0.27 | 2.4→0.8 | 0 |
| dynamic-object | 0 | 0 | — | — | — | 0 |
| interruption | 1 | 0 | 14.9 / 2.7 / 53 | 4.5 / 0.53 | 3.1→0.5 | 1 |
| repeated-frames | 0 | 0 | — | — | — | 0 |
| room-loop | 2 | 0 | 28.7 / 9.6 / 85 | 12.7 / 2.69 | 14.2→2.2, 0.4→0.8 | 0 |
| room-scan | 3 | 0 | 38.3 / 6.5 / 43 | 5.5 / 0.29 | 6.9→3.7, 6.5→1.4, 9.9→0.8 | 4 |
| large-area | 0 | 0 | — | — | — | 2 |
| street | 0 | 0 | — | — | — | 0 |
| fast-turn | 1 | 0 | 14.8 / 2.6 / 58 | 1.6 / 0.32 | 1.5→0.8 | 0 |
| occlusion | 1 | 0 | 14.6 / 1.9 / 50 | 3.3 / 0.48 | 2.7→1.1 | 0 |
| twin-walls | 1 | 0 | 25.5 / 5.5 / 53 | 20.2 / 2.30 | 15.1→6.1 | 1 |
| wrong-marker | 0 | 0 | — | — | — | 0 |
| moved-marker | 1 | 0 | 16.3 / 3.3 / 73 | 1.3 / 0.27 | 1.0→0.5 | 0 |

- street: tracked 17.6 s after the marker left, need ≥ 20 s; no accepted marker re-acquisition
