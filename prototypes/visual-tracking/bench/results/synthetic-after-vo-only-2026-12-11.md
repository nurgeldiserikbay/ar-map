# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-11T13:50:33.811Z, label after-vo-only, IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 1.8 / 3.3 | 0.23 / 0.39 | 0.6 / 0.11 | 11.0 / 2.19 (reacquired) | 1.4 | 0.0 % | 0.7 % | 0 / 0 | 1.1 (1.4) | 0 | 11.9 / 19.0 |
| walk-3m | ok | 98 % | 5.3 / 19.7 | 0.72 / 1.56 | 1.1 / 0.21 | 27.9 / 6.73 (reacquired) | 19.7 | 0.9 % | 2.9 % | 1 / 1 (0.6 s) | 19.5 (19.7), 4.7 (3.5) | 0 | 11.8 / 18.9 |
| pure-rotation | ok | 57 % | 0.9 / 3.7 | 0.19 / 0.57 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.3 s) | — | 0 | 9.6 / 17.3 |
| floor-only | ok | 100 % | 2.2 / 3.9 | 0.54 / 1.16 | 0.6 / 0.19 | 11.0 / 2.19 (reacquired) | 2.6 | 1.6 % | 1.2 % | 0 / 0 | 2.6 (2.6) | 0 | 11.2 / 16.9 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 3.7 |
| motion-blur | ok | 95 % | 4.8 / 13.3 | 0.40 / 1.11 | 1.7 / 0.25 | 4.8 / 1.18 (lost) | 2.0 | 0.8 % | 1.7 % | 1 / 1 (0.9 s) | 1.2 (1.2) | 0 | 11.1 / 17.4 |
| dynamic-object | ok | 100 % | 1.8 / 4.1 | 0.57 / 1.04 | 1.1 / 0.21 | 11.0 / 2.19 (reacquired) | 4.1 | 0.2 % | 1.9 % | 0 / 0 | 4.4 (4.1) | 0 | 11.7 / 18.8 |
| interruption | **FAIL** | 100 % | 4.5 / 25.2 | 0.35 / 1.38 | 2.9 / 0.41 | 11.0 / 2.19 (reacquired) | 25.1 | 11.0 % | 11.5 % | 0 / 0 | 25.8 (25.1) | 0 | 11.0 / 17.5 |
| repeated-frames | ok | 100 % | 2.9 / 5.6 | 0.39 / 0.73 | 1.0 / 0.24 | 11.0 / 2.19 (reacquired) | 2.9 | 0.4 % | 1.3 % | 0 / 0 | 2.3 (2.9) | 0 | 11.6 / 19.3 |
| room-loop | **FAIL** | 43 % | 7.9 / 26.0 | 0.54 / 3.03 | 3.0 / 0.37 | 7.2 / 2.39 (lost) | 26.0 | 15.1 % | 10.9 % | 2 / 2 (10.2 s) | — | 0 | 5.8 / 14.5 |
| large-area | **FAIL** | 78 % | 40.2 / 93.6 | 1.92 / 6.71 | 3.4 / 0.27 | 21.8 / 9.17 (lost) | 17.5 | 2.0 % | 1.9 % | 1 / 1 (10.7 s) | — | 67 | 11.9 / 22.1 |
| fast-turn | ok | 96 % | 2.4 / 7.0 | 0.24 / 0.48 | 1.2 / 0.21 | 4.7 / 1.12 (lost) | 2.1 | 0.4 % | 1.9 % | 2 / 2 (0.4 s) | 0.8 (0.8) | 0 | 10.8 / 20.0 |
| occlusion | ok | 93 % | 1.4 / 4.0 | 0.26 / 0.46 | 1.0 / 0.20 | 4.5 / 1.13 (lost) | 2.5 | 0.4 % | 2.2 % | 1 / 1 (1.2 s) | 1.2 (2.1) | 0 | 10.4 / 18.0 |
| twin-walls | **FAIL** | 100 % | 33.1 / 56.5 | 4.01 / 7.36 | 3.9 / 0.57 | 21.4 / 5.16 (reacquired) | 56.4 | 5.7 % | 10.9 % | 0 / 0 | 56.7 (56.4) | 48 | 11.9 / 19.6 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 |
| moved-marker | ok | 100 % | 0.9 / 1.8 | 0.13 / 0.23 | 0.5 / 0.10 | 11.0 / 2.19 (reacquired) | 0.6 | 0.2 % | 0.3 % | 0 / 0 | 1.2 (0.6) | 87 | 11.6 / 18.4 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 2.2 / 3.3 | 0.29 | — | 78 | 47.7 | 129 | 595 | 184 | 126 | initialized 1, marker-reacquired 1 |
| walk-3m | 5.9 / 19.7 | 0.81 | 0.6 | 79 | 41.3 | 135 | 1216 | 494 | 257 | initialized 1, marker-reacquired 2, lost 1, relocalized 1 |
| pure-rotation | 1.0 / 3.0 | 0.12 | 2.0, 4.7 | 115 | 28.6 | 136 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 2.7 / 3.9 | 0.80 | — | 86 | 23.5 | 124 | 616 | 194 | 130 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 784 | 4.5 | 88 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 6.2 / 13.3 | 0.57 | 0.9 | 91 | 37.4 | 119 | 523 | 135 | 110 | initialized 1, lost 1, relocalized 2, marker-reacquired 1 |
| dynamic-object | 2.2 / 4.1 | 0.82 | — | 82 | 32.8 | 136 | 632 | 186 | 133 | initialized 1, marker-reacquired 1 |
| interruption | 5.8 / 25.2 | 0.46 | — | 89 | 35.4 | 148 | 606 | 134 | 128 | initialized 1, frame-gap 1, relocalized 1, marker-reacquired 1 |
| repeated-frames | 3.7 / 5.6 | 0.51 | — | 83 | 29.5 | 161 | 604 | 169 | 127 | initialized 1, marker-reacquired 1 |
| room-loop | 11.5 / 26.0 | 0.94 | 20.2, 0.2 | 160 | 25.9 | 143 | 315 | 73 | 66 | initialized 1, lost 2, relocalized 2, drifting-map-dropped 1, marker-reacquired 1 |
| large-area | 42.9 / 93.6 | 2.14 | 10.7 | 85 | 31.6 | 172 | 1565 | 524 | 330 | initialized 1, lost 1, relocalized 1, drifting-map-dropped 1, marker-reacquired 1, marker-conflict 67 |
| fast-turn | 3.1 / 7.0 | 0.30 | 0.5, 0.3 | 100 | 31.4 | 146 | 528 | 132 | 111 | initialized 1, lost 2, relocalized 5, marker-reacquired 1 |
| occlusion | 1.7 / 4.0 | 0.35 | 1.2 | 113 | 26.1 | 129 | 524 | 125 | 111 | initialized 1, lost 1, relocalized 3, marker-reacquired 1 |
| twin-walls | 36.8 / 56.5 | 4.84 | — | 78 | 28.7 | 130 | 1159 | 382 | 244 | initialized 1, marker-reacquired 1, marker-conflict 48 |
| wrong-marker | — / — | — | — | 6690 | 0.3 | 109 | 0 | 0 | 0 | — |
| moved-marker | 1.1 / 1.6 | 0.13 | — | 83 | 29.6 | 132 | 598 | 180 | 126 | initialized 1, marker-conflict 87, marker-reacquired 1 |

- interruption: ATE max 25 cm > 25 cm
- room-loop: tracked 7.2 s after the marker left, need ≥ 20 s; no accepted marker re-acquisition
- large-area: 161 poses with error > 0.5 m (fabricated pose); 67 unexpected marker conflicts
- twin-walls: 112 poses with error > 0.5 m (fabricated pose); 48 unexpected marker conflicts; ATE max 56 cm > 50 cm
