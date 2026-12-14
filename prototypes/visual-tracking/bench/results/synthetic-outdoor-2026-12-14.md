# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-14T06:33:44.739Z, label outdoor, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.23 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.3 | 0.6 % | 0.1 % | 0 / 0 | 0.9 (0.3) | 0 | 13.8 / 28.2 | 23, 8.59 / 70.41 / 72.48 |
| walk-3m | ok | 98 % | 2.3 / 4.0 | 0.31 / 0.47 | 0.4 / 0.09 | 27.9 / 6.73 (reacquired) | 3.8 | 0.2 % | 0.6 % | 1 / 1 (0.6 s) | 3.6 (3.8), 1.8 (0.5) | 0 | 13.9 / 20.9 | 66, 5.85 / 13.33 / 34.94 |
| pure-rotation | ok | 57 % | 0.9 / 3.7 | 0.19 / 0.57 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.3 s) | — | 0 | 11.5 / 16.8 | 2, 1.05 / 1.09 / 1.09 |
| floor-only | ok | 100 % | 0.7 / 1.8 | 0.16 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 1.0 | 0.1 % | 0.4 % | 0 / 0 | 1.3 (1.0) | 0 | 13.4 / 18.7 | 23, 5.52 / 16.02 / 31.95 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 4.3 | 0, — / — / — |
| motion-blur | ok | 95 % | 4.2 / 11.1 | 0.31 / 0.88 | 1.6 / 0.23 | 4.8 / 1.18 (lost) | 1.3 | 0.0 % | 1.1 % | 1 / 1 (0.9 s) | 1.3 (0.5) | 0 | 12.9 / 18.8 | 11, 4.71 / 11.26 / 11.26 |
| dynamic-object | ok | 100 % | 0.9 / 1.9 | 0.32 / 0.50 | 0.5 / 0.13 | 11.0 / 2.19 (reacquired) | 1.9 | 2.1 % | 0.8 % | 0 / 0 | 2.3 (1.9) | 0 | 13.7 / 21.2 | 23, 4.93 / 10.17 / 10.58 |
| interruption | ok | 100 % | 3.6 / 17.6 | 0.36 / 0.98 | 1.7 / 0.28 | 11.0 / 2.19 (reacquired) | 0.2 | 21.2 % | 0.1 % | 0 / 0 | 0.9 (0.2) | 0 | 13.2 / 19.4 | 9, 3.73 / 12.22 / 12.22 |
| repeated-frames | ok | 100 % | 1.3 / 2.5 | 0.30 / 0.57 | 0.6 / 0.20 | 11.0 / 2.19 (reacquired) | 1.4 | 0.3 % | 0.7 % | 0 / 0 | 0.7 (1.4) | 0 | 13.6 / 20.5 | 24, 4.49 / 9.72 / 10.76 |
| room-loop | ok | 100 % | 5.4 / 12.5 | 1.27 / 2.49 | 1.1 / 0.19 | 27.6 / 10.63 (reacquired) | 3.2 | 2.3 % | 0.3 % | 0 / 0 | 2.9 (3.2) | 0 | 14.3 / 23.6 | 93, 5.20 / 9.18 / 14.83 |
| room-scan | ok | 100 % | 2.3 / 5.1 | 0.31 / 0.46 | 0.5 / 0.07 | 53.1 / 10.77 (reacquired) | 1.0 | 0.1 % | 0.1 % | 0 / 0 | 1.3 (1.0) | 0 | 14.1 / 25.5 | 101, 5.93 / 10.69 / 13.95 |
| large-area | ok | 100 % | 6.9 / 13.4 | 0.73 / 1.60 | 1.5 / 0.19 | 32.5 / 13.94 (reacquired) | 10.3 | 1.1 % | 0.7 % | 0 / 0 | 13.0 (10.3), 13.5 (13.4) | 0 | 15.5 / 25.6 | 153, 4.83 / 9.93 / 13.71 |
| street | **FAIL** | 60 % | 64.3 / 144.8 | 0.30 / 0.50 | 5.7 / 0.15 | 20.3 / 14.75 (lost) | 144.8 | 8.8 % | 9.8 % | 1 / 1 (18.6 s) | — | 0 | 13.5 / 22.1 | 116, 3.87 / 9.41 / 25.89 |
| fast-turn | ok | 96 % | 2.2 / 7.1 | 0.27 / 0.71 | 1.2 / 0.22 | 4.7 / 1.12 (lost) | 0.8 | 0.4 % | 0.8 % | 2 / 2 (0.4 s) | 1.7 (0.8) | 0 | 12.8 / 18.8 | 11, 5.16 / 12.14 / 12.14 |
| occlusion | ok | 93 % | 2.7 / 6.6 | 0.28 / 0.71 | 1.3 / 0.22 | 4.5 / 1.13 (lost) | 0.9 | 0.1 % | 0.8 % | 1 / 1 (1.2 s) | 5.7 (6.3) | 0 | 12.2 / 17.4 | 10, 4.76 / 11.12 / 11.12 |
| twin-walls | ok | 100 % | 20.3 / 32.2 | 1.58 / 2.72 | 3.2 / 0.26 | 21.4 / 5.16 (reacquired) | 25.5 | 9.9 % | 4.9 % | 0 / 0 | 25.4 (25.5) | 0 | 13.9 / 22.7 | 44, 7.18 / 13.09 / 13.60 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.26 | 0.5 / 0.11 | 11.0 / 2.19 (reacquired) | 0.8 | 1.2 % | 0.4 % | 0 / 0 | 1.1 (0.8) | 87 | 13.1 / 16.9 | 10, 6.67 / 17.44 / 17.44 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.11 | — | 62 | 85.6 | 125 | 588 | 183 | 124 | initialized 1, marker-reacquired 1 |
| walk-3m | 2.5 / 3.8 | 0.34 | 0.6 | 68 | 51.2 | 134 | 1195 | 482 | 252 | initialized 1, marker-reacquired 2, lost 1, relocalized 1 |
| pure-rotation | 1.0 / 3.0 | 0.12 | 2.0, 4.7 | 100 | 37.5 | 143 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.18 | — | 72 | 45.6 | 126 | 608 | 193 | 128 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 674 | 5.8 | 137 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 5.4 / 11.1 | 0.41 | 0.9 | 81 | 27.6 | 132 | 517 | 134 | 109 | initialized 1, lost 1, relocalized 2, loop-rejected 1, loop-closed 1, marker-reacquired 1 |
| dynamic-object | 1.0 / 1.9 | 0.43 | — | 70 | 35.7 | 140 | 609 | 178 | 128 | initialized 1, marker-reacquired 1 |
| interruption | 4.7 / 17.6 | 0.51 | — | 76 | 28.1 | 133 | 511 | 126 | 108 | initialized 1, frame-gap 1, relocalized 2, loop-rejected 2, marker-reacquired 1 |
| repeated-frames | 1.6 / 2.5 | 0.36 | — | 71 | 32.4 | 123 | 600 | 170 | 127 | initialized 1, marker-reacquired 1 |
| room-loop | 6.2 / 12.5 | 1.58 | — | 65 | 44.0 | 153 | 1179 | 443 | 249 | initialized 1, loop-rejected 2, loop-closed 1, marker-reacquired 1 |
| room-scan | 2.4 / 5.1 | 0.33 | — | 64 | 51.8 | 144 | 1437 | 600 | 303 | initialized 1, loop-rejected 4, loop-closed 1, marker-reacquired 1 |
| large-area | 7.4 / 13.4 | 0.77 | — | 59 | 51.5 | 193 | 1538 | 600 | 324 | initialized 1, marker-reacquired 2 |
| street | 75.4 / 144.8 | 0.34 | 18.6 | 82 | 40.5 | 153 | 842 | 360 | 178 | initialized 1, lost 1, relocalized 1, drifting-map-dropped 1, marker-reacquired 1 |
| fast-turn | 2.8 / 7.1 | 0.35 | 0.5, 0.3 | 93 | 28.9 | 131 | 516 | 133 | 109 | initialized 1, lost 2, relocalized 5, loop-closed 1, marker-reacquired 1 |
| occlusion | 3.5 / 6.6 | 0.36 | 1.2 | 100 | 26.4 | 118 | 522 | 126 | 110 | initialized 1, lost 1, relocalized 2, loop-rejected 1, marker-reacquired 1 |
| twin-walls | 23.9 / 32.2 | 2.09 | — | 68 | 35.5 | 140 | 1120 | 377 | 236 | initialized 1, loop-rejected 2, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 7004 | 0.2 | 138 | 0 | 0 | 0 | — |
| moved-marker | 0.8 / 1.4 | 0.11 | — | 75 | 28.4 | 135 | 599 | 179 | 126 | initialized 1, marker-conflict 87, marker-reacquired 1 |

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
| street | 0 | 0 | — | — | — | 0 |
| fast-turn | 1 | 0 | 14.6 / 1.7 / 50 | 6.0 / 0.67 | 6.8→0.2 | 0 |
| occlusion | 0 | 0 | — | — | — | 1 |
| twin-walls | 0 | 0 | — | — | — | 2 |
| wrong-marker | 0 | 0 | — | — | — | 0 |
| moved-marker | 0 | 0 | — | — | — | 0 |

- street: 199 poses with error > 0.5 m (fabricated pose); no accepted marker re-acquisition
