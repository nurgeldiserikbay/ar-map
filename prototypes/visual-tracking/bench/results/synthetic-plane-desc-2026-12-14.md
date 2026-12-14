# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-14T08:03:33.079Z, label plane-desc, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.23 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.3 | 0.6 % | 0.1 % | 0 / 0 | 0.9 (0.3) | 0 | 15.2 / 34.7 | 23, 22.44 / 69.61 / 80.43 |
| walk-3m | ok | 98 % | 2.3 / 4.0 | 0.31 / 0.47 | 0.4 / 0.09 | 27.9 / 6.73 (reacquired) | 3.8 | 0.2 % | 0.6 % | 1 / 1 (0.6 s) | 3.6 (3.8), 1.8 (0.5) | 0 | 15.7 / 32.0 | 66, 7.28 / 14.42 / 41.36 |
| pure-rotation | ok | 57 % | 0.9 / 3.7 | 0.19 / 0.57 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.3 s) | — | 0 | 12.8 / 19.8 | 2, 1.06 / 1.18 / 1.18 |
| floor-only | ok | 100 % | 0.7 / 1.8 | 0.16 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 1.0 | 0.1 % | 0.4 % | 0 / 0 | 1.3 (1.0) | 0 | 15.8 / 26.0 | 23, 5.22 / 32.41 / 68.61 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 4.8 | 0, — / — / — |
| motion-blur | ok | 95 % | 4.1 / 10.3 | 0.30 / 0.88 | 1.6 / 0.23 | 4.8 / 1.18 (lost) | 1.3 | 0.0 % | 1.1 % | 1 / 1 (0.9 s) | 1.3 (0.6) | 0 | 15.7 / 25.2 | 11, 8.56 / 12.92 / 12.92 |
| dynamic-object | ok | 100 % | 0.9 / 1.9 | 0.32 / 0.50 | 0.5 / 0.13 | 11.0 / 2.19 (reacquired) | 1.9 | 2.1 % | 0.8 % | 0 / 0 | 2.3 (1.9) | 0 | 16.6 / 28.2 | 23, 6.32 / 13.03 / 14.88 |
| interruption | ok | 100 % | 3.6 / 17.6 | 0.36 / 0.98 | 1.7 / 0.28 | 11.0 / 2.19 (reacquired) | 0.2 | 21.2 % | 0.1 % | 0 / 0 | 0.9 (0.2) | 0 | 15.6 / 26.2 | 9, 6.61 / 10.04 / 10.04 |
| repeated-frames | ok | 100 % | 1.3 / 2.5 | 0.30 / 0.57 | 0.6 / 0.20 | 11.0 / 2.19 (reacquired) | 1.4 | 0.3 % | 0.7 % | 0 / 0 | 0.7 (1.4) | 0 | 16.7 / 28.3 | 24, 5.40 / 14.43 / 14.99 |
| room-loop | ok | 100 % | 5.1 / 12.2 | 1.22 / 2.49 | 1.1 / 0.19 | 27.6 / 10.63 (reacquired) | 4.6 | 1.8 % | 0.4 % | 0 / 0 | 4.5 (4.6) | 0 | 19.0 / 35.6 | 94, 6.41 / 12.26 / 16.53 |
| room-scan | ok | 100 % | 2.3 / 4.2 | 0.33 / 0.47 | 0.5 / 0.08 | 53.1 / 10.77 (reacquired) | 3.3 | 0.2 % | 0.3 % | 0 / 0 | 3.6 (3.3) | 0 | 16.7 / 43.8 | 101, 7.24 / 13.07 / 26.37 |
| large-area | ok | 100 % | 6.9 / 13.4 | 0.73 / 1.60 | 1.5 / 0.19 | 32.5 / 13.94 (reacquired) | 10.3 | 1.1 % | 0.7 % | 0 / 0 | 13.0 (10.3), 13.5 (13.4) | 0 | 16.8 / 33.4 | 153, 5.09 / 9.52 / 13.47 |
| street | **FAIL** | 60 % | 64.3 / 144.8 | 0.30 / 0.50 | 5.7 / 0.15 | 20.3 / 14.75 (lost) | 144.8 | 8.8 % | 9.8 % | 1 / 1 (18.6 s) | — | 0 | 14.7 / 26.5 | 116, 4.52 / 9.19 / 25.82 |
| fast-turn | ok | 96 % | 2.2 / 7.1 | 0.27 / 0.71 | 1.2 / 0.23 | 4.7 / 1.12 (lost) | 0.8 | 0.4 % | 0.8 % | 2 / 2 (0.4 s) | 1.7 (1.5) | 0 | 13.7 / 23.7 | 11, 6.34 / 16.79 / 16.79 |
| occlusion | ok | 93 % | 2.5 / 6.0 | 0.27 / 0.70 | 1.2 / 0.21 | 4.5 / 1.13 (lost) | 0.9 | 0.1 % | 0.8 % | 1 / 1 (1.2 s) | 2.2 (2.7) | 0 | 13.3 / 19.8 | 10, 5.12 / 12.24 / 12.24 |
| twin-walls | ok | 100 % | 20.2 / 32.2 | 1.80 / 2.74 | 4.0 / 0.46 | 21.4 / 5.16 (reacquired) | 15.0 | 3.6 % | 2.9 % | 0 / 0 | 15.5 (15.0) | 0 | 17.3 / 31.6 | 43, 8.91 / 19.16 / 25.49 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.2 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.26 | 0.5 / 0.11 | 11.0 / 2.19 (reacquired) | 0.8 | 1.2 % | 0.4 % | 0 / 0 | 1.1 (0.8) | 87 | 17.8 / 27.6 | 10, 8.97 / 16.21 / 16.21 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.11 | — | 55 | 94.4 | 135 | 588 | 183 | 124 | initialized 1, marker-reacquired 1 |
| walk-3m | 2.5 / 3.8 | 0.34 | 0.6 | 55 | 74.8 | 149 | 1195 | 482 | 252 | initialized 1, marker-reacquired 2, lost 1, relocalized 1 |
| pure-rotation | 1.0 / 3.0 | 0.12 | 2.0, 4.7 | 89 | 32.3 | 151 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.18 | — | 57 | 93.2 | 125 | 608 | 193 | 128 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 611 | 5.9 | 77 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 5.3 / 10.3 | 0.41 | 0.9 | 64 | 42.5 | 147 | 516 | 134 | 109 | initialized 1, lost 1, relocalized 2, loop-closed 1, marker-reacquired 1 |
| dynamic-object | 1.0 / 1.9 | 0.43 | — | 55 | 43.8 | 143 | 609 | 178 | 128 | initialized 1, marker-reacquired 1 |
| interruption | 4.7 / 17.6 | 0.51 | — | 62 | 32.1 | 154 | 511 | 126 | 108 | initialized 1, frame-gap 1, relocalized 2, loop-rejected 2, marker-reacquired 1 |
| repeated-frames | 1.6 / 2.5 | 0.36 | — | 54 | 58.5 | 159 | 600 | 170 | 127 | initialized 1, marker-reacquired 1 |
| room-loop | 5.8 / 12.2 | 1.52 | — | 48 | 71.4 | 161 | 1181 | 443 | 249 | initialized 1, loop-closed 1, marker-reacquired 1 |
| room-scan | 2.4 / 4.2 | 0.35 | — | 49 | 75.4 | 169 | 1447 | 600 | 305 | initialized 1, loop-rejected 3, loop-closed 1, marker-reacquired 1 |
| large-area | 7.4 / 13.4 | 0.77 | — | 52 | 78.9 | 167 | 1538 | 600 | 324 | initialized 1, marker-reacquired 2 |
| street | 75.4 / 144.8 | 0.34 | 18.6 | 71 | 45.7 | 150 | 842 | 360 | 178 | initialized 1, lost 1, relocalized 1, drifting-map-dropped 1, marker-reacquired 1 |
| fast-turn | 2.8 / 7.1 | 0.36 | 0.5, 0.3 | 79 | 45.6 | 142 | 516 | 134 | 109 | initialized 1, lost 2, relocalized 5, loop-closed 1, marker-reacquired 1 |
| occlusion | 3.2 / 6.0 | 0.33 | 1.2 | 92 | 29.0 | 126 | 522 | 125 | 110 | initialized 1, lost 1, relocalized 2, loop-closed 1, marker-reacquired 1 |
| twin-walls | 23.6 / 32.2 | 2.14 | — | 51 | 52.0 | 137 | 1282 | 384 | 270 | initialized 1, loop-closed 1, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 5705 | 0.4 | 134 | 0 | 0 | 0 | — |
| moved-marker | 0.8 / 1.4 | 0.11 | — | 53 | 37.7 | 164 | 599 | 179 | 126 | initialized 1, marker-conflict 87, marker-reacquired 1 |

Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):

| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |
|---|---|---|---|---|---|---|
| walk-1m | 0 | 0 | — | — | — | 0 |
| walk-3m | 0 | 0 | — | — | — | 0 |
| pure-rotation | 0 | 0 | — | — | — | 0 |
| floor-only | 0 | 0 | — | — | — | 0 |
| low-texture | 0 | 0 | — | — | — | 0 |
| motion-blur | 1 | 0 | 14.3 / 1.8 / 51 | 7.8 / 0.67 | 8.7→0.8 | 0 |
| dynamic-object | 0 | 0 | — | — | — | 0 |
| interruption | 0 | 0 | — | — | — | 2 |
| repeated-frames | 0 | 0 | — | — | — | 0 |
| room-loop | 1 | 0 | 28.6 / 9.7 / 80 | 11.6 / 2.21 | 12.2→0.8 | 0 |
| room-scan | 1 | 0 | 50.8 / 10.1 / 28 | 5.3 / 0.41 | 3.5→4.2 | 3 |
| large-area | 0 | 0 | — | — | — | 0 |
| street | 0 | 0 | — | — | — | 0 |
| fast-turn | 1 | 0 | 14.6 / 2.6 / 60 | 5.4 / 0.61 | 6.8→0.5 | 0 |
| occlusion | 1 | 0 | 14.4 / 2.8 / 56 | 5.2 / 0.71 | 5.0→1.1 | 0 |
| twin-walls | 1 | 0 | 25.6 / 5.4 / 40 | 32.2 / 3.88 | 26.5→14.2 | 0 |
| wrong-marker | 0 | 0 | — | — | — | 0 |
| moved-marker | 0 | 0 | — | — | — | 0 |

- street: 199 poses with error > 0.5 m (fabricated pose); no accepted marker re-acquisition
