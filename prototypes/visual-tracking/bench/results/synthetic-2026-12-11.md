# P0-07 synthetic bench (SYNTHETIC, not a device measurement)

Date 2026-12-11T09:33:59.519Z, 20 fps, marker detection every 1 frame(s) while tracking, render 640×480 → tracking 320×240, Node v22.23.5.

| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| walk-1m | ok | 100 % | 1.4 / 2.7 | 0.20 / 0.33 | 0.6 / 0.10 | 11.0 / 2.20 (reacquired) | 1.7 | 0.5 % | 0.8 % | 0 / 0 | 1.4 (1.7) | 0 | 12.0 / 18.0 |
| walk-3m | ok | 98 % | 9.5 / 35.6 | 1.20 / 2.01 | 1.5 / 0.27 | 27.9 / 6.79 (reacquired) | 35.6 | 1.3 % | 5.2 % | 1 / 1 (0.8 s) | 36.8 (35.6), 4.3 (5.3) | 0 | 11.4 / 17.1 |
| pure-rotation | ok | 57 % | 1.0 / 5.6 | 0.22 / 0.61 | 0.6 / 0.20 | 2.1 / 0.01 (lost) | 2.3 | — | — | 2 / 2 (3.4 s) | — | 0 | 9.9 / 17.1 |
| floor-only | ok | 100 % | 3.5 / 6.2 | 0.81 / 1.63 | 1.0 / 0.24 | 11.0 / 2.20 (reacquired) | 3.8 | 0.2 % | 1.7 % | 0 / 0 | 3.5 (3.8) | 0 | 10.8 / 15.8 |
| low-texture | ok | 39 % | 3.8 / 14.4 | 0.73 / 4.28 | 3.3 / 1.12 | — | — | — | — | 1 / 1 (11.1 s) | — | 0 | 0.2 / 3.8 |
| motion-blur | ok | 95 % | 1.1 / 2.9 | 0.23 / 0.48 | 0.9 / 0.16 | 4.8 / 1.19 (lost) | 2.9 | 2.7 % | 2.5 % | 1 / 1 (0.9 s) | 2.4 (2.5) | 0 | 11.3 / 16.5 |
| dynamic-object | ok | 100 % | 3.0 / 6.1 | 0.34 / 0.82 | 1.0 / 0.17 | 11.0 / 2.20 (reacquired) | 1.6 | 1.4 % | 0.7 % | 0 / 0 | 2.0 (1.6) | 0 | 11.4 / 16.0 |
| interruption | ok | 100 % | 3.7 / 8.7 | 0.38 / 0.94 | 1.5 / 0.24 | 11.0 / 2.20 (reacquired) | 1.5 | 14.5 % | 0.7 % | 0 / 0 | 1.1 (1.5) | 0 | 10.2 / 13.7 |
| repeated-frames | ok | 100 % | 4.1 / 7.4 | 0.53 / 1.02 | 1.3 / 0.28 | 11.0 / 2.20 (reacquired) | 4.0 | 0.9 % | 1.8 % | 0 / 0 | 3.5 (4.0) | 0 | 11.0 / 15.0 |
| wrong-marker | ok | 0 % | — / — | — / — | — / — | — | — | — | — | 0 / 0 | — | 0 | 0.1 / 0.2 |
| moved-marker | ok | 100 % | 1.2 / 2.3 | 0.18 / 0.30 | 0.5 / 0.10 | 11.0 / 2.20 (reacquired) | 1.4 | 0.8 % | 0.7 % | 0 / 0 | 1.2 (1.4) | 85 | 11.5 / 15.8 |

