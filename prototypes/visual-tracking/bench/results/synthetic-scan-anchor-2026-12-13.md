# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-13T21:16:39.284Z, label scan-anchor, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.23 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.3 | 0.6 % | 0.1 % | 0 / 0 | 0.9 (0.3) | 0 | 11.3 / 24.3 | 23, 15.84 / 49.49 / 49.66 |
| walk-3m | ok | 98 % | 2.3 / 4.0 | 0.31 / 0.47 | 0.4 / 0.09 | 27.9 / 6.73 (reacquired) | 3.8 | 0.2 % | 0.6 % | 1 / 1 (0.6 s) | 3.6 (3.8), 1.8 (0.5) | 0 | 11.4 / 18.5 | 66, 4.78 / 11.33 / 26.11 |
| pure-rotation | ok | 57 % | 0.9 / 3.7 | 0.19 / 0.57 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.3 s) | — | 0 | 9.3 / 13.3 | 2, 0.91 / 2.75 / 2.75 |
| floor-only | ok | 100 % | 0.7 / 1.8 | 0.16 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 1.0 | 0.1 % | 0.4 % | 0 / 0 | 1.3 (1.0) | 0 | 10.9 / 16.2 | 23, 4.29 / 25.74 / 41.09 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 3.5 | 0, — / — / — |
| motion-blur | ok | 95 % | 4.2 / 11.1 | 0.31 / 0.88 | 1.6 / 0.23 | 4.8 / 1.18 (lost) | 1.3 | 0.0 % | 1.1 % | 1 / 1 (0.9 s) | 1.3 (0.5) | 0 | 10.8 / 16.0 | 11, 3.86 / 14.46 / 14.46 |
| dynamic-object | ok | 100 % | 0.9 / 1.9 | 0.32 / 0.50 | 0.5 / 0.13 | 11.0 / 2.19 (reacquired) | 1.9 | 2.1 % | 0.8 % | 0 / 0 | 2.3 (1.9) | 0 | 11.4 / 17.6 | 23, 4.49 / 10.53 / 11.48 |
| interruption | ok | 100 % | 3.6 / 17.6 | 0.36 / 0.98 | 1.7 / 0.28 | 11.0 / 2.19 (reacquired) | 0.2 | 21.2 % | 0.1 % | 0 / 0 | 0.9 (0.2) | 0 | 10.6 / 15.0 | 9, 3.20 / 8.55 / 8.55 |
| repeated-frames | ok | 100 % | 1.3 / 2.5 | 0.30 / 0.57 | 0.6 / 0.20 | 11.0 / 2.19 (reacquired) | 1.4 | 0.3 % | 0.7 % | 0 / 0 | 0.7 (1.4) | 0 | 11.3 / 16.9 | 24, 3.48 / 11.43 / 11.66 |
| room-loop | ok | 100 % | 5.4 / 12.5 | 1.27 / 2.49 | 1.1 / 0.19 | 27.6 / 10.63 (reacquired) | 3.2 | 2.3 % | 0.3 % | 0 / 0 | 2.9 (3.2) | 0 | 12.0 / 22.1 | 93, 5.00 / 9.61 / 22.50 |
| room-scan | **FAIL** | 100 % | 3.7 / 6.3 | 0.52 / 1.07 | 0.5 / 0.09 | 53.1 / 10.77 (reacquired) | 1.8 | 0.4 % | 0.2 % | 0 / 0 | 1.9 (1.8) | 0 | 11.4 / 21.7 | 99, 4.94 / 10.42 / 11.37 |
| large-area | ok | 100 % | 6.2 / 10.5 | 0.77 / 1.61 | 1.2 / 0.17 | 32.5 / 13.94 (reacquired) | 8.4 | 0.8 % | 0.6 % | 0 / 0 | 12.3 (8.4), 10.5 (10.5) | 0 | 12.0 / 18.6 | 153, 3.82 / 7.85 / 17.54 |
| fast-turn | ok | 96 % | 2.2 / 7.1 | 0.27 / 0.71 | 1.2 / 0.22 | 4.7 / 1.12 (lost) | 0.8 | 0.4 % | 0.8 % | 2 / 2 (0.4 s) | 1.7 (0.8) | 0 | 10.2 / 13.7 | 11, 4.83 / 9.29 / 9.29 |
| occlusion | ok | 93 % | 2.7 / 6.6 | 0.28 / 0.71 | 1.3 / 0.22 | 4.5 / 1.13 (lost) | 0.9 | 0.1 % | 0.8 % | 1 / 1 (1.2 s) | 5.7 (6.3) | 0 | 9.9 / 13.1 | 10, 4.43 / 9.97 / 9.97 |
| twin-walls | ok | 100 % | 20.3 / 32.2 | 1.58 / 2.72 | 3.2 / 0.26 | 21.4 / 5.16 (reacquired) | 25.5 | 9.9 % | 4.9 % | 0 / 0 | 25.4 (25.5) | 0 | 11.5 / 18.4 | 44, 6.19 / 13.29 / 14.11 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.26 | 0.5 / 0.11 | 11.0 / 2.19 (reacquired) | 0.8 | 1.2 % | 0.4 % | 0 / 0 | 1.1 (0.8) | 87 | 11.5 / 15.4 | 10, 7.11 / 14.36 / 14.36 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.11 | — | 76 | 60.9 | 130 | 588 | 183 | 124 | initialized 1, marker-reacquired 1 |
| walk-3m | 2.5 / 3.8 | 0.34 | 0.6 | 82 | 40.2 | 131 | 1195 | 482 | 252 | initialized 1, marker-reacquired 2, lost 1, relocalized 1 |
| pure-rotation | 1.0 / 3.0 | 0.12 | 2.0, 4.7 | 125 | 20.2 | 138 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.18 | — | 87 | 53.5 | 124 | 608 | 193 | 128 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 835 | 4.3 | 94 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 5.4 / 11.1 | 0.41 | 0.9 | 95 | 25.4 | 135 | 517 | 134 | 109 | initialized 1, lost 1, relocalized 2, loop-rejected 1, loop-closed 1, marker-reacquired 1 |
| dynamic-object | 1.0 / 1.9 | 0.43 | — | 83 | 25.2 | 130 | 609 | 178 | 128 | initialized 1, marker-reacquired 1 |
| interruption | 4.7 / 17.6 | 0.51 | — | 94 | 28.7 | 157 | 511 | 126 | 108 | initialized 1, frame-gap 1, relocalized 2, loop-rejected 2, marker-reacquired 1 |
| repeated-frames | 1.6 / 2.5 | 0.36 | — | 86 | 28.0 | 133 | 600 | 170 | 127 | initialized 1, marker-reacquired 1 |
| room-loop | 6.2 / 12.5 | 1.58 | — | 74 | 35.9 | 145 | 1179 | 443 | 249 | initialized 1, loop-rejected 2, loop-closed 1, marker-reacquired 1 |
| room-scan | 3.9 / 6.3 | 0.57 | — | 79 | 36.4 | 151 | 1436 | 600 | 303 | initialized 1, loop-rejected 4, loop-closed 2, marker-reacquired 1 |
| large-area | 6.7 / 10.5 | 0.84 | — | 77 | 32.0 | 147 | 1421 | 600 | 300 | initialized 1, marker-reacquired 2 |
| fast-turn | 2.8 / 7.1 | 0.35 | 0.5, 0.3 | 117 | 21.0 | 147 | 516 | 133 | 109 | initialized 1, lost 2, relocalized 5, loop-closed 1, marker-reacquired 1 |
| occlusion | 3.5 / 6.6 | 0.36 | 1.2 | 123 | 22.2 | 139 | 522 | 126 | 110 | initialized 1, lost 1, relocalized 2, loop-rejected 1, marker-reacquired 1 |
| twin-walls | 23.9 / 32.2 | 2.09 | — | 83 | 31.5 | 135 | 1120 | 377 | 236 | initialized 1, loop-rejected 2, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 6816 | 0.2 | 136 | 0 | 0 | 0 | — |
| moved-marker | 0.8 / 1.4 | 0.11 | — | 86 | 22.6 | 123 | 599 | 179 | 126 | initialized 1, marker-conflict 87, marker-reacquired 1 |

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
| room-scan | 2 | 1 | 36.0 / 6.7 / 34 | 4.6 / 0.79 | 1.3→5.4, 6.3→1.9 | 4 |
| large-area | 0 | 0 | — | — | — | 0 |
| fast-turn | 1 | 0 | 14.6 / 1.7 / 50 | 6.0 / 0.67 | 6.8→0.2 | 0 |
| occlusion | 0 | 0 | — | — | — | 1 |
| twin-walls | 0 | 0 | — | — | — | 2 |
| wrong-marker | 0 | 0 | — | — | — | 0 |
| moved-marker | 0 | 0 | — | — | — | 0 |

- room-scan: 1 accepted loop closures made the true error worse (false loop)
