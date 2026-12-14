# Seeds bench (SYNTHETIC, not a device measurement)

2026-12-14T16:18:20.435Z, 2 noise seeds per scenario, 20 fps, marker detection every 1 frame(s), IMU on, gait on, tracker config {}.

| scenario | passed | ATE rms median / worst, cm | ATE max worst, cm | end err w/o marker median, cm | failed seeds |
|---|---|---|---|---|---|
| walk-1m | 2 / 2 | 0.4 / 0.5 | 1.5 | 0.5 | — |
| walk-3m | 2 / 2 | 1.6 / 3.1 | 5.3 | 3.1 | — |
| pure-rotation | 2 / 2 | 1.3 / 1.5 | 6.2 | 1.5 | — |
| floor-only | 2 / 2 | 1.6 / 1.6 | 2.9 | 1.1 | — |
| low-texture | 2 / 2 | 1.6 / 2.8 | 8.7 | — | — |
| motion-blur | 2 / 2 | 1.0 / 1.1 | 3.7 | 2.2 | — |
| dynamic-object | 2 / 2 | 0.6 / 0.8 | 1.8 | 1.2 | — |
| interruption | 2 / 2 | 0.4 / 0.6 | 1.5 | 1.0 | — |
| repeated-frames | 2 / 2 | 0.8 / 1.2 | 2.8 | 0.6 | — |
| wrong-marker | 2 / 2 | — / — | — | — | — |
| moved-marker | 2 / 2 | 0.9 / 1.0 | 3.3 | 1.7 | — |
