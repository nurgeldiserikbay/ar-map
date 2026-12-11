# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-11T12:34:17.622Z, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 1.8 / 3.3 | 0.23 / 0.39 | 0.6 / 0.11 | 11.0 / 2.19 (reacquired) | 1.4 | 0.0 % | 0.7 % | 0 / 0 | 1.1 (1.4) | 0 | 11.5 / 18.8 |
| walk-3m | ok | 98 % | 5.3 / 19.7 | 0.71 / 1.56 | 1.1 / 0.21 | 27.9 / 6.73 (reacquired) | 19.7 | 0.9 % | 2.9 % | 1 / 1 (0.6 s) | 19.5 (19.7), 5.1 (3.9) | 0 | 11.6 / 18.8 |
| pure-rotation | ok | 57 % | 0.9 / 3.7 | 0.19 / 0.57 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.3 s) | — | 0 | 9.9 / 16.3 |
| floor-only | ok | 100 % | 2.2 / 3.9 | 0.54 / 1.16 | 0.6 / 0.19 | 11.0 / 2.19 (reacquired) | 2.6 | 1.6 % | 1.2 % | 0 / 0 | 2.6 (2.6) | 0 | 10.9 / 16.0 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 3.9 |
| motion-blur | ok | 95 % | 4.8 / 13.3 | 0.40 / 1.11 | 1.7 / 0.25 | 4.8 / 1.18 (lost) | 2.0 | 0.8 % | 1.7 % | 1 / 1 (0.9 s) | 1.2 (1.2) | 0 | 10.8 / 17.1 |
| dynamic-object | ok | 100 % | 1.8 / 4.1 | 0.57 / 1.04 | 1.1 / 0.21 | 11.0 / 2.19 (reacquired) | 4.1 | 0.2 % | 1.9 % | 0 / 0 | 4.4 (4.1) | 0 | 11.5 / 17.5 |
| interruption | **FAIL** | 100 % | 4.4 / 25.2 | 0.33 / 1.38 | 2.9 / 0.39 | 11.0 / 2.19 (reacquired) | 25.1 | 11.0 % | 11.5 % | 0 / 0 | 25.8 (25.1) | 0 | 10.9 / 18.2 |
| repeated-frames | ok | 100 % | 2.9 / 5.6 | 0.39 / 0.73 | 1.0 / 0.24 | 11.0 / 2.19 (reacquired) | 2.9 | 0.4 % | 1.3 % | 0 / 0 | 2.3 (2.9) | 0 | 11.4 / 19.0 |
| room-loop | **FAIL** | 43 % | 7.9 / 26.0 | 0.54 / 3.03 | 3.0 / 0.37 | 7.2 / 2.39 (lost) | 26.0 | 15.1 % | 10.9 % | 2 / 2 (10.2 s) | — | 0 | 5.7 / 13.6 |
| large-area | **FAIL** | 78 % | 40.2 / 93.6 | 1.92 / 6.71 | 3.4 / 0.27 | 21.8 / 9.17 (lost) | 17.5 | 2.0 % | 1.9 % | 1 / 1 (10.7 s) | — | 67 | 11.4 / 17.7 |
| fast-turn | ok | 96 % | 2.4 / 7.0 | 0.24 / 0.48 | 1.2 / 0.21 | 4.7 / 1.12 (lost) | 2.1 | 0.4 % | 1.9 % | 2 / 2 (0.4 s) | 0.8 (0.8) | 0 | 10.7 / 16.6 |
| occlusion | ok | 93 % | 1.4 / 4.0 | 0.27 / 0.46 | 1.0 / 0.21 | 4.5 / 1.13 (lost) | 2.5 | 0.4 % | 2.2 % | 1 / 1 (1.2 s) | 1.2 (2.1) | 0 | 10.5 / 16.0 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 |
| moved-marker | **FAIL** | 100 % | 114.9 / 234.6 | 5.91 / 23.39 | 13.7 / 1.48 | 9.5 / 1.62 (reacquired) | 1.1 | 0.5 % | 0.7 % | 0 / 0 | 221.7 (1.1) | 117 | 11.5 / 16.0 |
| twin-walls | **FAIL** | 100 % | 34.0 / 56.5 | 4.33 / 8.07 | 5.5 / 1.00 | 21.4 / 5.16 (reacquired) | 56.4 | 5.7 % | 10.9 % | 0 / 0 | 56.7 (56.4) | 0 | 12.0 / 20.7 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 2.2 / 3.3 | 0.29 | — | 80 | 48.9 | 118 | 595 | 60 | 126 | initialized 1, marker-reacquired 1 |
| walk-3m | 5.9 / 19.7 | 0.80 | 0.6 | 83 | 41.5 | 128 | 1200 | 60 | 253 | initialized 1, marker-reacquired 2, lost 1, relocalized 1 |
| pure-rotation | 1.0 / 3.0 | 0.12 | 2.0, 4.7 | 115 | 22.1 | 132 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 2.7 / 3.9 | 0.80 | — | 89 | 22.3 | 134 | 620 | 60 | 131 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 775 | 5.2 | 99 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 6.2 / 13.3 | 0.57 | 0.9 | 95 | 22.3 | 123 | 523 | 60 | 110 | initialized 1, lost 1, relocalized 2, marker-reacquired 1 |
| dynamic-object | 2.2 / 4.1 | 0.82 | — | 84 | 27.5 | 122 | 636 | 60 | 134 | initialized 1, marker-reacquired 1 |
| interruption | 5.8 / 25.2 | 0.46 | — | 90 | 34.2 | 137 | 556 | 60 | 117 | initialized 1, frame-gap 1, relocalized 1, marker-reacquired 1 |
| repeated-frames | 3.7 / 5.6 | 0.51 | — | 85 | 24.2 | 127 | 605 | 60 | 128 | initialized 1, marker-reacquired 1 |
| room-loop | 11.5 / 26.0 | 0.94 | 20.2, 0.2 | 163 | 38.9 | 151 | 315 | 60 | 66 | initialized 1, lost 2, relocalized 2, drifting-map-dropped 1, marker-reacquired 1 |
| large-area | 42.9 / 93.6 | 2.14 | 10.7 | 93 | 33.4 | 151 | 1200 | 60 | 253 | initialized 1, lost 1, relocalized 1, drifting-map-dropped 1, marker-reacquired 1, marker-conflict 67 |
| fast-turn | 3.1 / 7.0 | 0.30 | 0.5, 0.3 | 110 | 23.4 | 123 | 527 | 60 | 111 | initialized 1, lost 2, relocalized 5, marker-reacquired 1 |
| occlusion | 1.7 / 4.0 | 0.35 | 1.2 | 116 | 24.2 | 132 | 529 | 60 | 112 | initialized 1, lost 1, relocalized 3, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 6914 | 0.3 | 118 | 0 | 0 | 0 | — |
| moved-marker | 113.8 / 234.6 | 5.69 | — | 85 | 28.0 | 136 | 654 | 60 | 138 | initialized 1, marker-conflict 117, marker-reacquired 1 |
| twin-walls | 38.3 / 56.5 | 4.89 | — | 76 | 45.4 | 124 | 1036 | 60 | 219 | initialized 1, marker-reacquired 1 |

- interruption: ATE max 25 cm > 25 cm
- room-loop: tracked 7.2 s after the marker left, need ≥ 20 s; no accepted marker re-acquisition
- large-area: 161 poses with error > 0.5 m (fabricated pose); 67 unexpected marker conflicts
- moved-marker: 90 poses with error > 0.5 m (fabricated pose); ATE max 235 cm > 25 cm
- twin-walls: 112 poses with error > 0.5 m (fabricated pose); ATE max 56 cm > 50 cm
