# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-12T09:02:20.200Z, label before-vo, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.23 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.3 | 0.6 % | 0.1 % | 0 / 0 | 0.9 (0.3) | 0 | 13.7 / 32.5 | 23, 19.57 / 123.05 / 130.12 |
| walk-3m | ok | 98 % | 2.3 / 4.0 | 0.31 / 0.47 | 0.4 / 0.09 | 27.9 / 6.73 (reacquired) | 3.8 | 0.2 % | 0.6 % | 1 / 1 (0.6 s) | 3.6 (3.8), 1.8 (0.5) | 0 | 14.2 / 28.0 | 66, 9.77 / 51.96 / 59.14 |
| pure-rotation | ok | 57 % | 0.9 / 3.7 | 0.19 / 0.57 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.3 s) | — | 0 | 10.4 / 19.7 | 2, 1.33 / 4.06 / 4.06 |
| floor-only | ok | 100 % | 0.7 / 1.8 | 0.16 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 1.0 | 0.1 % | 0.4 % | 0 / 0 | 1.3 (1.0) | 0 | 11.6 / 18.2 | 23, 3.91 / 13.64 / 24.27 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 3.8 | 0, — / — / — |
| motion-blur | ok | 95 % | 4.3 / 12.9 | 0.31 / 0.88 | 1.6 / 0.22 | 4.8 / 1.18 (lost) | 1.3 | 0.0 % | 1.1 % | 1 / 1 (0.9 s) | 1.2 (0.4) | 0 | 11.0 / 19.0 | 11, 7.49 / 14.86 / 14.86 |
| dynamic-object | ok | 100 % | 0.9 / 1.9 | 0.32 / 0.50 | 0.5 / 0.13 | 11.0 / 2.19 (reacquired) | 1.9 | 2.1 % | 0.8 % | 0 / 0 | 2.3 (1.9) | 0 | 11.9 / 18.7 | 23, 4.00 / 10.02 / 11.52 |
| interruption | ok | 100 % | 3.6 / 17.6 | 0.36 / 0.98 | 1.7 / 0.28 | 11.0 / 2.19 (reacquired) | 0.2 | 21.2 % | 0.1 % | 0 / 0 | 0.9 (0.2) | 0 | 11.1 / 17.3 | 9, 3.80 / 11.76 / 11.76 |
| repeated-frames | ok | 100 % | 1.3 / 2.5 | 0.30 / 0.57 | 0.6 / 0.20 | 11.0 / 2.19 (reacquired) | 1.4 | 0.3 % | 0.7 % | 0 / 0 | 0.7 (1.4) | 0 | 12.2 / 22.2 | 24, 4.83 / 12.30 / 13.50 |
| room-loop | **FAIL** | 100 % | 6.4 / 12.5 | 1.41 / 2.49 | 1.0 / 0.18 | 27.6 / 10.63 (reacquired) | 12.2 | 0.7 % | 1.1 % | 0 / 0 | 11.8 (12.2) | 0 | 12.7 / 21.8 | 96, 5.71 / 10.17 / 13.46 |
| large-area | ok | 100 % | 6.2 / 10.5 | 0.77 / 1.61 | 1.2 / 0.17 | 32.5 / 13.94 (reacquired) | 8.4 | 0.8 % | 0.6 % | 0 / 0 | 12.3 (8.4), 10.5 (10.5) | 0 | 13.3 / 22.4 | 153, 3.90 / 10.35 / 18.95 |
| fast-turn | ok | 96 % | 2.2 / 7.1 | 0.27 / 0.71 | 1.2 / 0.21 | 4.7 / 1.12 (lost) | 0.8 | 0.4 % | 0.8 % | 2 / 2 (0.4 s) | 1.6 (0.7) | 0 | 11.3 / 20.8 | 11, 7.62 / 20.66 / 20.66 |
| occlusion | ok | 93 % | 2.7 / 6.6 | 0.28 / 0.71 | 1.3 / 0.22 | 4.5 / 1.13 (lost) | 0.9 | 0.1 % | 0.8 % | 1 / 1 (1.2 s) | 5.7 (6.3) | 0 | 10.3 / 17.5 | 10, 3.96 / 12.70 / 12.70 |
| twin-walls | ok | 100 % | 20.3 / 32.2 | 1.58 / 2.72 | 3.2 / 0.26 | 21.4 / 5.16 (reacquired) | 25.5 | 9.9 % | 4.9 % | 0 / 0 | 25.4 (25.5) | 0 | 12.4 / 22.7 | 44, 6.89 / 15.08 / 24.33 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.2 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.26 | 0.5 / 0.11 | 11.0 / 2.19 (reacquired) | 0.8 | 1.2 % | 0.4 % | 0 / 0 | 1.1 (0.8) | 87 | 11.9 / 18.9 | 10, 6.21 / 16.77 / 16.77 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.11 | — | 54 | 156.2 | 130 | 588 | 183 | 124 | initialized 1, marker-reacquired 1 |
| walk-3m | 2.5 / 3.8 | 0.34 | 0.6 | 62 | 84.4 | 142 | 1195 | 482 | 252 | initialized 1, marker-reacquired 2, lost 1, relocalized 1 |
| pure-rotation | 1.0 / 3.0 | 0.12 | 2.0, 4.7 | 102 | 33.6 | 159 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.18 | — | 81 | 35.8 | 131 | 608 | 193 | 128 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 735 | 6.8 | 43 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 5.5 / 12.9 | 0.42 | 0.9 | 90 | 33.5 | 136 | 517 | 133 | 109 | initialized 1, lost 1, relocalized 2, marker-reacquired 1 |
| dynamic-object | 1.0 / 1.9 | 0.43 | — | 80 | 28.3 | 135 | 609 | 178 | 128 | initialized 1, marker-reacquired 1 |
| interruption | 4.7 / 17.6 | 0.51 | — | 91 | 25.2 | 125 | 511 | 126 | 108 | initialized 1, frame-gap 1, relocalized 2, marker-reacquired 1 |
| repeated-frames | 1.6 / 2.5 | 0.36 | — | 73 | 35.4 | 135 | 600 | 170 | 127 | initialized 1, marker-reacquired 1 |
| room-loop | 7.3 / 12.5 | 1.77 | — | 73 | 32.8 | 157 | 1176 | 443 | 248 | initialized 1, marker-reacquired 1 |
| large-area | 6.7 / 10.5 | 0.84 | — | 68 | 40.7 | 158 | 1421 | 600 | 300 | initialized 1, marker-reacquired 2 |
| fast-turn | 2.8 / 7.1 | 0.35 | 0.5, 0.3 | 96 | 35.6 | 137 | 517 | 135 | 109 | initialized 1, lost 2, relocalized 5, marker-reacquired 1 |
| occlusion | 3.5 / 6.6 | 0.36 | 1.2 | 114 | 24.0 | 138 | 522 | 126 | 110 | initialized 1, lost 1, relocalized 2, marker-reacquired 1 |
| twin-walls | 23.9 / 32.2 | 2.09 | — | 74 | 49.2 | 138 | 1120 | 377 | 236 | initialized 1, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 6481 | 0.3 | 111 | 0 | 0 | 0 | — |
| moved-marker | 0.8 / 1.4 | 0.11 | — | 80 | 27.6 | 133 | 599 | 179 | 126 | initialized 1, marker-conflict 87, marker-reacquired 1 |

Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):

| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |
|---|---|---|---|---|---|---|
| walk-1m | 0 | 0 | — | — | — | 0 |
| walk-3m | 0 | 0 | — | — | — | 0 |
| pure-rotation | 0 | 0 | — | — | — | 0 |
| floor-only | 0 | 0 | — | — | — | 0 |
| low-texture | 0 | 0 | — | — | — | 0 |
| motion-blur | 0 | 0 | — | — | — | 0 |
| dynamic-object | 0 | 0 | — | — | — | 0 |
| interruption | 0 | 0 | — | — | — | 0 |
| repeated-frames | 0 | 0 | — | — | — | 0 |
| room-loop | 0 | 0 | — | — | — | 0 |
| large-area | 0 | 0 | — | — | — | 0 |
| fast-turn | 0 | 0 | — | — | — | 0 |
| occlusion | 0 | 0 | — | — | — | 0 |
| twin-walls | 0 | 0 | — | — | — | 0 |
| wrong-marker | 0 | 0 | — | — | — | 0 |
| moved-marker | 0 | 0 | — | — | — | 0 |

- room-loop: no markerless loop closure that reduced the error
