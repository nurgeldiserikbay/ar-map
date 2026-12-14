# Уличный режим (опора на землю), 2026-12-14 — SYNTHETIC

Комнаты (17 сценариев) — режим выключен, таблицы совпадают с main построчно. Улица — сценарий сам включает outdoor; прогон с проверкой TS ↔ C++/WASM BA и с IMU. Описание: docs/outdoor.md, итерация 3.

## Комнаты, часть 1
# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-14T11:47:44.928Z, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.23 | 0.4 / 0.09 | 11.0 / 2.19 (reacquired) | 0.3 | 0.6 % | 0.1 % | 0 / 0 | 0.9 (0.3) | 0 | 17.1 / 52.4 | 23, 26.19 / 126.27 / 157.72 |
| walk-3m | ok | 98 % | 2.3 / 4.0 | 0.31 / 0.47 | 0.4 / 0.09 | 27.9 / 6.73 (reacquired) | 3.8 | 0.2 % | 0.6 % | 1 / 1 (0.6 s) | 3.6 (3.8), 1.8 (0.5) | 0 | 17.1 / 43.4 | 66, 10.95 / 25.35 / 112.84 |
| pure-rotation | ok | 57 % | 0.9 / 3.7 | 0.19 / 0.57 | 0.7 / 0.21 | 2.0 / 0.00 (lost) | 0.2 | — | — | 2 / 2 (3.3 s) | — | 0 | 12.0 / 22.3 | 2, 1.02 / 1.05 / 1.05 |
| floor-only | ok | 100 % | 0.7 / 1.8 | 0.16 / 0.30 | 0.4 / 0.11 | 11.0 / 2.19 (reacquired) | 1.0 | 0.1 % | 0.4 % | 0 / 0 | 1.3 (1.0) | 0 | 13.9 / 23.7 | 23, 5.86 / 14.85 / 37.86 |
| low-texture | ok | 39 % | 2.0 / 8.9 | 0.47 / 1.42 | 2.4 / 0.82 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 4.2 | 0, — / — / — |
| motion-blur | ok | 95 % | 4.1 / 10.3 | 0.30 / 0.88 | 1.6 / 0.23 | 4.8 / 1.18 (lost) | 1.3 | 0.0 % | 1.1 % | 1 / 1 (0.9 s) | 1.3 (0.6) | 0 | 13.5 / 24.6 | 11, 8.19 / 16.06 / 16.06 |
| dynamic-object | ok | 100 % | 0.9 / 1.9 | 0.32 / 0.50 | 0.5 / 0.13 | 11.0 / 2.19 (reacquired) | 1.9 | 2.1 % | 0.8 % | 0 / 0 | 2.3 (1.9) | 0 | 14.6 / 26.3 | 23, 7.86 / 15.21 / 17.76 |
| interruption | ok | 100 % | 3.6 / 17.6 | 0.36 / 0.98 | 1.7 / 0.28 | 11.0 / 2.19 (reacquired) | 0.2 | 21.2 % | 0.1 % | 0 / 0 | 0.9 (0.2) | 0 | 13.6 / 22.2 | 9, 3.57 / 13.14 / 13.14 |
| repeated-frames | ok | 100 % | 1.3 / 2.5 | 0.30 / 0.57 | 0.6 / 0.20 | 11.0 / 2.19 (reacquired) | 1.4 | 0.3 % | 0.7 % | 0 / 0 | 0.7 (1.4) | 0 | 14.3 / 24.1 | 24, 4.61 / 10.11 / 11.86 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | 0.7 / 1.1 | 0.11 | — | 44 | 175.2 | 125 | 588 | 183 | 124 | initialized 1, marker-reacquired 1 |
| walk-3m | 2.5 / 3.8 | 0.34 | 0.6 | 48 | 143.8 | 143 | 1195 | 482 | 252 | initialized 1, marker-reacquired 2, lost 1, relocalized 1 |
| pure-rotation | 1.0 / 3.0 | 0.12 | 2.0, 4.7 | 91 | 33.6 | 153 | 175 | 30 | 37 | initialized 1, lost 2, relocalized 2, marker-reacquired 1 |
| floor-only | 0.9 / 1.2 | 0.18 | — | 67 | 52.2 | 118 | 608 | 193 | 128 | initialized 1, marker-reacquired 1 |
| low-texture | — / — | — | 11.1 | 699 | 5.3 | 132 | 28 | 19 | 6 | initialized 1, lost 1, relocalized 1, marker-reacquired 1 |
| motion-blur | 5.3 / 10.3 | 0.41 | 0.9 | 73 | 44.5 | 133 | 516 | 134 | 109 | initialized 1, lost 1, relocalized 2, loop-closed 1, marker-reacquired 1 |
| dynamic-object | 1.0 / 1.9 | 0.43 | — | 62 | 46.5 | 136 | 609 | 178 | 128 | initialized 1, marker-reacquired 1 |
| interruption | 4.7 / 17.6 | 0.51 | — | 71 | 32.7 | 142 | 511 | 126 | 108 | initialized 1, frame-gap 1, relocalized 2, loop-rejected 2, marker-reacquired 1 |
| repeated-frames | 1.6 / 2.5 | 0.36 | — | 66 | 38.1 | 130 | 600 | 170 | 127 | initialized 1, marker-reacquired 1 |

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


## Комнаты, часть 2
# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-14T11:49:46.489Z, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| room-loop | ok | 100 % | 5.1 / 12.2 | 1.22 / 2.49 | 1.1 / 0.19 | 27.6 / 10.63 (reacquired) | 4.6 | 1.8 % | 0.4 % | 0 / 0 | 4.5 (4.6) | 0 | 18.1 / 45.0 | 94, 10.43 / 79.45 / 211.55 |
| room-scan | ok | 100 % | 2.3 / 4.2 | 0.33 / 0.47 | 0.5 / 0.08 | 53.1 / 10.77 (reacquired) | 3.3 | 0.2 % | 0.3 % | 0 / 0 | 3.6 (3.3) | 0 | 15.4 / 44.5 | 101, 8.14 / 22.83 / 76.56 |
| large-area | ok | 100 % | 6.9 / 13.4 | 0.73 / 1.60 | 1.5 / 0.19 | 32.5 / 13.94 (reacquired) | 10.3 | 1.1 % | 0.7 % | 0 / 0 | 13.0 (10.3), 13.5 (13.4) | 0 | 15.7 / 33.1 | 153, 4.79 / 14.27 / 27.13 |
| fast-turn | ok | 96 % | 2.2 / 7.1 | 0.27 / 0.71 | 1.2 / 0.23 | 4.7 / 1.12 (lost) | 0.8 | 0.4 % | 0.8 % | 2 / 2 (0.4 s) | 1.7 (1.5) | 0 | 13.5 / 21.7 | 11, 7.09 / 18.44 / 18.44 |
| occlusion | ok | 93 % | 2.5 / 6.0 | 0.27 / 0.70 | 1.2 / 0.21 | 4.5 / 1.13 (lost) | 0.9 | 0.1 % | 0.8 % | 1 / 1 (1.2 s) | 2.2 (2.7) | 0 | 12.7 / 19.5 | 10, 3.50 / 10.10 / 10.10 |
| twin-walls | ok | 100 % | 20.2 / 32.2 | 1.80 / 2.74 | 4.0 / 0.46 | 21.4 / 5.16 (reacquired) | 15.0 | 3.6 % | 2.9 % | 0 / 0 | 15.5 (15.0) | 0 | 14.5 / 24.7 | 43, 8.24 / 13.18 / 14.27 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 | 0, — / — / — |
| moved-marker | ok | 100 % | 0.7 / 1.8 | 0.12 / 0.26 | 0.5 / 0.11 | 11.0 / 2.19 (reacquired) | 0.8 | 1.2 % | 0.4 % | 0 / 0 | 1.1 (0.8) | 87 | 14.3 / 19.1 | 10, 7.12 / 17.94 / 17.94 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| room-loop | 5.8 / 12.2 | 1.52 | — | 43 | 234.8 | 156 | 1181 | 443 | 249 | initialized 1, loop-closed 1, marker-reacquired 1 |
| room-scan | 2.4 / 4.2 | 0.35 | — | 51 | 100.4 | 161 | 1447 | 600 | 305 | initialized 1, loop-rejected 3, loop-closed 1, marker-reacquired 1 |
| large-area | 7.4 / 13.4 | 0.77 | — | 55 | 63.7 | 161 | 1538 | 600 | 324 | initialized 1, marker-reacquired 2 |
| fast-turn | 2.8 / 7.1 | 0.36 | 0.5, 0.3 | 84 | 33.1 | 139 | 516 | 134 | 109 | initialized 1, lost 2, relocalized 5, loop-closed 1, marker-reacquired 1 |
| occlusion | 3.2 / 6.0 | 0.33 | 1.2 | 95 | 25.8 | 145 | 522 | 125 | 110 | initialized 1, lost 1, relocalized 2, loop-closed 1, marker-reacquired 1 |
| twin-walls | 23.6 / 32.2 | 2.14 | — | 65 | 39.5 | 145 | 1282 | 384 | 270 | initialized 1, loop-closed 1, marker-reacquired 1 |
| wrong-marker | — / — | — | — | 6561 | 0.3 | 115 | 0 | 0 | 0 | — |
| moved-marker | 0.8 / 1.4 | 0.11 | — | 69 | 29.2 | 131 | 599 | 179 | 126 | initialized 1, marker-conflict 87, marker-reacquired 1 |

Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):

| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |
|---|---|---|---|---|---|---|
| room-loop | 1 | 0 | 28.6 / 9.7 / 80 | 11.6 / 2.21 | 12.2→0.8 | 0 |
| room-scan | 1 | 0 | 50.8 / 10.1 / 28 | 5.3 / 0.41 | 3.5→4.2 | 3 |
| large-area | 0 | 0 | — | — | — | 0 |
| fast-turn | 1 | 0 | 14.6 / 2.6 / 60 | 5.4 / 0.61 | 6.8→0.5 | 0 |
| occlusion | 1 | 0 | 14.4 / 2.8 / 56 | 5.2 / 0.71 | 5.0→1.1 | 0 |
| twin-walls | 1 | 0 | 25.6 / 5.4 / 40 | 32.2 / 3.88 | 26.5→14.2 | 0 |
| wrong-marker | 0 | 0 | — | — | — | 0 |
| moved-marker | 0 | 0 | — | — | — | 0 |


## Улица (BA проверен TS ↔ WASM)
# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-14T11:44:01.727Z, local BA TS, checked against C++/WASM, KLT/detector/PnP TS (src/vision.ts), IMU off, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| street | ok | 100 % | 13.6 / 34.2 | 1.12 / 3.70 | 2.4 / 0.27 | 38.9 / 29.31 (reacquired) | 17.0 | 0.3 % | 0.6 % | 0 / 0 | 17.3 (17.0) | 0 | 20.1 / 50.2 | 239, 8.58 / 29.73 / 100.63 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| street | 14.9 / 34.2 | 1.31 | — | 41 | 125.2 | 144 | 2370 | 600 | 500 | initialized 1, marker-reacquired 1 |

Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):

| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |
|---|---|---|---|---|---|---|
| street | 0 | 0 | — | — | — | 0 |

TS ↔ C++/WASM local BA on the same 239 windows: max pose difference 1.65e-12 m (camera centre) / 2.02e-13 (largest rotation-matrix entry), max point difference 1.44e-8 m, max relative cost difference 1.46e-13, different iteration count 0, different outlier count 0; total time TS 2214 ms, WASM 333 ms.


## Улица с IMU
# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-14T11:44:04.020Z, local BA TS (src/ba.ts), KLT/detector/PnP TS (src/vision.ts), IMU synthetic 60 Hz (sim/imu.ts), 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| street | ok | 100 % | 12.8 / 33.2 | 0.60 / 1.99 | 2.2 / 0.20 | 38.9 / 29.31 (reacquired) | 10.7 | 0.3 % | 0.4 % | 0 / 0 | 10.6 (10.7) | 0 | 20.3 / 52.7 | 258, 7.80 / 37.78 / 139.09 |

Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):

| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |
|---|---|---|---|---|---|---|---|---|---|---|
| street | 14.0 / 33.2 | 0.70 | — | 39 | 156.3 | 169 | 2324 | 600 | 490 | initialized 1, imu-synced 1, marker-reacquired 1 |

Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):

| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |
|---|---|---|---|---|---|---|
| street | 0 | 0 | — | — | — | 0 |

