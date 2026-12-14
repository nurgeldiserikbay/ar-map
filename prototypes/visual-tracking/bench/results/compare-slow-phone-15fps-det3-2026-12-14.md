# Сравнение: before → after (СИНТЕТИКА)

Значение «до» → «после». Стрелка ↓/↑ — изменение больше 5 %, в лучшую (✓) или худшую (✗) сторону. Время кадра сравнимо, только если оба прогона сделаны на одной машине.

## walk-1m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.9 | 1.0 | ↑ ✗ |
| ATE max, cm | 2.7 | 2.7 |  |
| ATE without marker rms, cm | 0.9 | 1.0 | ↑ ✗ |
| rotation error mean, ° | 0.13 | 0.11 | ↓ ✓ |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.7 | 15.0 |  |
| frame time p95, ms | 36.1 | 38.2 | ↑ ✗ |
| frame time max, ms | 88.8 | 80.9 | ↓ ✓ |
| local BA calls | 26 | 30 | ↑ ✓ |
| KLT stage p95, ms | 15.54 | 18.37 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.43 | 1.32 | ↓ ✓ |
| mapping stage p95, ms | 15.33 | 14.82 |  |
| relocalisation stage p95, ms | 9.30 | 0.92 | ↓ ✓ |
| local BA time p50, ms | 10.54 | 8.49 | ↓ ✓ |
| local BA time p95, ms | 42.58 | 37.21 | ↓ ✓ |
| local BA time max, ms | 69.05 | 56.51 | ↓ ✓ |
| throughput, fps | 56 | 54 |  |
| heap max, MB | 133 | 123 | ↓ ✓ |
| landmarks max | 590 | 595 |  |
| map size est., KB | 124 | 126 |  |

## walk-3m (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.0 | 2.2 | ↑ ✗ |
| ATE max, cm | 10.4 | 10.4 |  |
| ATE without marker rms, cm | 2.0 | 2.2 | ↑ ✗ |
| rotation error mean, ° | 0.30 | 0.29 |  |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 93 | 99 | ↑ ✓ |
| losses | 1 | 1 |  |
| recovery time mean, s | 2.80 | 0.53 | ↓ ✓ |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.6 | 17.2 | ↑ ✗ |
| frame time p95, ms | 25.4 | 32.1 | ↑ ✗ |
| frame time max, ms | 58.5 | 67.3 | ↑ ✗ |
| local BA calls | 66 | 68 |  |
| KLT stage p95, ms | 16.19 | 18.22 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.16 | 1.45 | ↑ ✗ |
| mapping stage p95, ms | 9.29 | 11.27 | ↑ ✗ |
| relocalisation stage p95, ms | 8.61 | 9.59 | ↑ ✗ |
| local BA time p50, ms | 5.13 | 5.65 | ↑ ✗ |
| local BA time p95, ms | 12.10 | 13.11 | ↑ ✗ |
| local BA time max, ms | 43.89 | 39.95 | ↓ ✓ |
| throughput, fps | 64 | 51 | ↓ ✗ |
| heap max, MB | 143 | 127 | ↓ ✓ |
| landmarks max | 917 | 1171 | ↑ ✓ |
| map size est., KB | 193 | 247 | ↑ ✗ |

## pure-rotation

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.4 | 1.2 | ↓ ✓ |
| ATE max, cm | 4.5 | 3.6 | ↓ ✓ |
| ATE without marker rms, cm | 1.7 | 1.5 | ↓ ✓ |
| rotation error mean, ° | 0.33 | 0.30 | ↓ ✓ |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 55 | 55 |  |
| losses | 2 | 2 |  |
| recovery time mean, s | 3.47 | 3.47 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.7 | 12.7 |  |
| frame time p95, ms | 21.6 | 21.9 |  |
| frame time max, ms | 49.9 | 42.8 | ↓ ✓ |
| local BA calls | 5 | 5 |  |
| KLT stage p95, ms | 16.21 | 16.42 |  |
| pose (PnP) stage p95, ms | 0.53 | 0.45 | ↓ ✓ |
| mapping stage p95, ms | 5.04 | 4.55 | ↓ ✓ |
| relocalisation stage p95, ms | 12.57 | 13.25 | ↑ ✗ |
| local BA time p50, ms | 8.35 | 8.94 | ↑ ✗ |
| local BA time p95, ms | 36.09 | 29.29 | ↓ ✓ |
| local BA time max, ms | 36.09 | 29.29 | ↓ ✓ |
| throughput, fps | 88 | 87 |  |
| heap max, MB | 140 | 148 | ↑ ✗ |
| landmarks max | 173 | 173 |  |
| map size est., KB | 36 | 36 |  |

## floor-only

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.7 | 2.4 | ↓ ✓ |
| ATE max, cm | 4.7 | 4.2 | ↓ ✓ |
| ATE without marker rms, cm | 2.9 | 2.6 | ↓ ✓ |
| rotation error mean, ° | 0.41 | 0.37 | ↓ ✓ |
| drift: end error w/o marker, cm | 1.3 | 0.2 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.5 | 14.4 | ↓ ✓ |
| frame time p95, ms | 31.6 | 25.6 | ↓ ✓ |
| frame time max, ms | 43.7 | 40.2 | ↓ ✓ |
| local BA calls | 26 | 26 |  |
| KLT stage p95, ms | 17.97 | 14.19 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.03 | 0.88 | ↓ ✓ |
| mapping stage p95, ms | 8.93 | 8.48 | ↓ ✓ |
| relocalisation stage p95, ms | 7.55 | 5.21 | ↓ ✓ |
| local BA time p50, ms | 4.86 | 4.82 |  |
| local BA time p95, ms | 10.70 | 8.77 | ↓ ✓ |
| local BA time max, ms | 22.55 | 14.69 | ↓ ✓ |
| throughput, fps | 57 | 63 | ↑ ✓ |
| heap max, MB | 114 | 118 |  |
| landmarks max | 598 | 598 |  |
| map size est., KB | 126 | 126 |  |

## low-texture

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 1.9 | ↓ ✓ |
| ATE max, cm | 10.9 | 8.5 | ↓ ✓ |
| ATE without marker rms, cm | 4.8 | — |  |
| rotation error mean, ° | 0.47 | 0.43 | ↓ ✓ |
| drift: end error w/o marker, cm | 2.6 | — |  |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | — |  |
| coverage, % | 39 | 39 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 11.07 | 11.07 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 0.2 | 0.2 | ↓ ✓ |
| frame time p95, ms | 5.9 | 4.8 | ↓ ✓ |
| frame time max, ms | 8.7 | 7.0 | ↓ ✓ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 1.33 | 0.95 | ↓ ✓ |
| pose (PnP) stage p95, ms | 0.13 | 0.13 |  |
| mapping stage p95, ms | 4.05 | 3.50 | ↓ ✓ |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 545 | 632 | ↑ ✓ |
| heap max, MB | 82 | 108 | ↑ ✗ |
| landmarks max | 24 | 26 | ↑ ✓ |
| map size est., KB | 5 | 5 | ↑ ✗ |

## motion-blur

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.3 | 1.6 | ↑ ✗ |
| ATE max, cm | 4.9 | 5.4 | ↑ ✗ |
| ATE without marker rms, cm | 1.3 | 1.7 | ↑ ✗ |
| rotation error mean, ° | 0.19 | 0.22 | ↑ ✗ |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 95 | 95 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.93 | 0.93 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 19.2 | 14.6 | ↓ ✓ |
| frame time p95, ms | 27.8 | 24.5 | ↓ ✓ |
| frame time max, ms | 48.9 | 35.3 | ↓ ✓ |
| local BA calls | 24 | 24 |  |
| KLT stage p95, ms | 17.92 | 15.59 | ↓ ✓ |
| pose (PnP) stage p95, ms | 0.73 | 0.86 | ↑ ✗ |
| mapping stage p95, ms | 8.79 | 8.03 | ↓ ✓ |
| relocalisation stage p95, ms | 4.19 | 3.24 | ↓ ✓ |
| local BA time p50, ms | 4.25 | 3.55 | ↓ ✓ |
| local BA time p95, ms | 11.11 | 8.09 | ↓ ✓ |
| local BA time max, ms | 12.61 | 9.85 | ↓ ✓ |
| throughput, fps | 53 | 66 | ↑ ✓ |
| heap max, MB | 122 | 129 | ↑ ✗ |
| landmarks max | 605 | 617 |  |
| map size est., KB | 128 | 130 |  |

## dynamic-object

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.1 | 1.0 |  |
| ATE max, cm | 2.6 | 2.6 |  |
| ATE without marker rms, cm | 1.1 | 1.1 |  |
| rotation error mean, ° | 0.14 | 0.13 | ↓ ✓ |
| drift: end error w/o marker, cm | 0.9 | 0.2 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.8 | 15.1 |  |
| frame time p95, ms | 25.2 | 27.7 | ↑ ✗ |
| frame time max, ms | 42.9 | 46.5 | ↑ ✗ |
| local BA calls | 27 | 30 | ↑ ✓ |
| KLT stage p95, ms | 16.44 | 14.05 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.18 | 1.23 |  |
| mapping stage p95, ms | 9.33 | 9.04 |  |
| relocalisation stage p95, ms | 0.28 | 0.30 | ↑ ✗ |
| local BA time p50, ms | 5.14 | 4.69 | ↓ ✓ |
| local BA time p95, ms | 9.58 | 12.66 | ↑ ✗ |
| local BA time max, ms | 11.08 | 13.05 | ↑ ✗ |
| throughput, fps | 62 | 61 |  |
| heap max, MB | 126 | 117 | ↓ ✓ |
| landmarks max | 611 | 610 |  |
| map size est., KB | 129 | 129 |  |

## interruption

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.8 | 2.7 |  |
| ATE max, cm | 6.8 | 5.6 | ↓ ✓ |
| ATE without marker rms, cm | 3.1 | 3.0 |  |
| rotation error mean, ° | 0.33 | 0.33 |  |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 13.4 | 14.2 | ↑ ✗ |
| frame time p95, ms | 22.3 | 20.8 | ↓ ✓ |
| frame time max, ms | 39.5 | 43.5 | ↑ ✗ |
| local BA calls | 13 | 17 | ↑ ✓ |
| KLT stage p95, ms | 14.31 | 14.77 |  |
| pose (PnP) stage p95, ms | 1.07 | 0.72 | ↓ ✓ |
| mapping stage p95, ms | 6.42 | 6.72 |  |
| relocalisation stage p95, ms | 0.23 | 0.18 | ↓ ✓ |
| local BA time p50, ms | 3.81 | 3.77 |  |
| local BA time p95, ms | 15.17 | 7.60 | ↓ ✓ |
| local BA time max, ms | 15.17 | 7.60 | ↓ ✓ |
| throughput, fps | 76 | 69 | ↓ ✗ |
| heap max, MB | 130 | 131 |  |
| landmarks max | 373 | 539 | ↑ ✓ |
| map size est., KB | 79 | 114 | ↑ ✗ |

## repeated-frames

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 3.1 | 3.1 |  |
| ATE max, cm | 5.0 | 6.1 | ↑ ✗ |
| ATE without marker rms, cm | 3.3 | 3.3 |  |
| rotation error mean, ° | 0.58 | 0.58 |  |
| drift: end error w/o marker, cm | 2.5 | 0.2 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.0 | 15.3 | ↑ ✗ |
| frame time p95, ms | 27.0 | 30.4 | ↑ ✗ |
| frame time max, ms | 40.3 | 41.5 |  |
| local BA calls | 26 | 26 |  |
| KLT stage p95, ms | 13.27 | 17.19 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.25 | 1.07 | ↓ ✓ |
| mapping stage p95, ms | 7.34 | 8.78 | ↑ ✗ |
| relocalisation stage p95, ms | 7.25 | 9.90 | ↑ ✗ |
| local BA time p50, ms | 3.79 | 4.44 | ↑ ✗ |
| local BA time p95, ms | 11.57 | 11.56 |  |
| local BA time max, ms | 12.21 | 15.30 | ↑ ✗ |
| throughput, fps | 66 | 59 | ↓ ✗ |
| heap max, MB | 120 | 133 | ↑ ✗ |
| landmarks max | 631 | 629 |  |
| map size est., KB | 133 | 133 |  |

## room-loop (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.5 | 6.8 | ↑ ✗ |
| ATE max, cm | 15.3 | 14.4 | ↓ ✓ |
| ATE without marker rms, cm | 4.8 | 7.1 | ↑ ✗ |
| rotation error mean, ° | 0.57 | 1.60 | ↑ ✗ |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 44 | 100 | ↑ ✓ |
| losses | 1 | 0 | ↓ ✓ |
| recovery time mean, s | 20.13 | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.3 | 17.9 | ↑ ✗ |
| frame time p95, ms | 21.8 | 39.3 | ↑ ✗ |
| frame time max, ms | 54.4 | 62.1 | ↑ ✗ |
| local BA calls | 10 | 94 | ↑ ✓ |
| KLT stage p95, ms | 16.76 | 18.95 | ↑ ✗ |
| pose (PnP) stage p95, ms | 0.56 | 2.33 | ↑ ✗ |
| mapping stage p95, ms | 5.19 | 12.74 | ↑ ✗ |
| relocalisation stage p95, ms | 13.10 | 9.71 | ↓ ✓ |
| local BA time p50, ms | 4.15 | 5.73 | ↑ ✗ |
| local BA time p95, ms | 10.69 | 11.68 | ↑ ✗ |
| local BA time max, ms | 10.69 | 13.69 | ↑ ✗ |
| throughput, fps | 103 | 48 | ↓ ✗ |
| heap max, MB | 162 | 149 | ↓ ✓ |
| landmarks max | 373 | 1185 | ↑ ✓ |
| map size est., KB | 79 | 250 | ↑ ✗ |

## room-scan

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.9 | 3.7 | ↑ ✗ |
| ATE max, cm | 6.0 | 9.9 | ↑ ✗ |
| ATE without marker rms, cm | 2.9 | 3.6 | ↑ ✗ |
| rotation error mean, ° | 0.24 | 0.22 | ↓ ✓ |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 18.3 | 15.3 | ↓ ✓ |
| frame time p95, ms | 39.2 | 34.7 | ↓ ✓ |
| frame time max, ms | 70.2 | 58.7 | ↓ ✓ |
| local BA calls | 103 | 100 |  |
| KLT stage p95, ms | 18.91 | 16.59 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.36 | 1.12 | ↓ ✓ |
| mapping stage p95, ms | 10.87 | 8.84 | ↓ ✓ |
| relocalisation stage p95, ms | 22.34 | 18.92 | ↓ ✓ |
| local BA time p50, ms | 5.23 | 5.07 |  |
| local BA time p95, ms | 13.95 | 10.34 | ↓ ✓ |
| local BA time max, ms | 16.43 | 14.09 | ↓ ✓ |
| throughput, fps | 48 | 55 | ↑ ✓ |
| heap max, MB | 139 | 138 |  |
| landmarks max | 1418 | 1485 |  |
| map size est., KB | 299 | 313 |  |

## large-area (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 7.5 | 7.8 |  |
| ATE max, cm | 16.6 | 14.8 | ↓ ✓ |
| ATE without marker rms, cm | 7.7 | 8.1 | ↑ ✗ |
| rotation error mean, ° | 0.49 | 0.35 | ↓ ✓ |
| drift: end error w/o marker, cm | 1.2 | 0.3 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 23.3 | 19.5 | ↓ ✓ |
| frame time p95, ms | 45.5 | 40.8 | ↓ ✓ |
| frame time max, ms | 100.1 | 66.1 | ↓ ✓ |
| local BA calls | 150 | 149 |  |
| KLT stage p95, ms | 20.62 | 20.32 |  |
| pose (PnP) stage p95, ms | 2.01 | 1.81 | ↓ ✓ |
| mapping stage p95, ms | 14.44 | 13.60 | ↓ ✓ |
| relocalisation stage p95, ms | 19.27 | 15.65 | ↓ ✓ |
| local BA time p50, ms | 5.77 | 5.23 | ↓ ✓ |
| local BA time p95, ms | 12.07 | 13.68 | ↑ ✗ |
| local BA time max, ms | 21.30 | 34.47 | ↑ ✗ |
| throughput, fps | 41 | 45 | ↑ ✓ |
| heap max, MB | 160 | 168 | ↑ ✗ |
| landmarks max | 1330 | 1433 | ↑ ✓ |
| map size est., KB | 281 | 302 | ↑ ✗ |

## street (до: FAIL) (после: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 11.2 | 11.2 |  |
| ATE max, cm | 36.3 | 36.3 |  |
| ATE without marker rms, cm | 11.9 | 11.9 |  |
| rotation error mean, ° | 0.55 | 0.55 |  |
| drift: end error w/o marker, cm | 0.1 | 0.1 |  |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.1 | 0.1 |  |
| coverage, % | 54 | 54 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 21.33 | 21.33 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.1 | 13.6 | ↓ ✓ |
| frame time p95, ms | 32.9 | 30.1 | ↓ ✓ |
| frame time max, ms | 49.5 | 47.5 |  |
| local BA calls | 107 | 107 |  |
| KLT stage p95, ms | 19.55 | 18.67 |  |
| pose (PnP) stage p95, ms | 1.26 | 1.41 | ↑ ✗ |
| mapping stage p95, ms | 12.93 | 10.98 | ↓ ✓ |
| relocalisation stage p95, ms | 13.63 | 11.72 | ↓ ✓ |
| local BA time p50, ms | 5.85 | 4.62 | ↓ ✓ |
| local BA time p95, ms | 14.54 | 10.77 | ↓ ✓ |
| local BA time max, ms | 26.52 | 24.55 | ↓ ✓ |
| throughput, fps | 65 | 75 | ↑ ✓ |
| heap max, MB | 139 | 170 | ↑ ✗ |
| landmarks max | 720 | 720 |  |
| map size est., KB | 152 | 152 |  |

После: tracked 17.6 s after the marker left, need ≥ 20 s; no accepted marker re-acquisition

## fast-turn

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.1 | 1.0 | ↓ ✓ |
| ATE max, cm | 3.2 | 2.9 | ↓ ✓ |
| ATE without marker rms, cm | 1.2 | 1.1 | ↓ ✓ |
| rotation error mean, ° | 0.19 | 0.18 | ↓ ✓ |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 95 | 96 |  |
| losses | 3 | 2 | ↓ ✓ |
| recovery time mean, s | 0.31 | 0.40 | ↑ ✗ |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 20.9 | 15.1 | ↓ ✓ |
| frame time p95, ms | 31.3 | 28.0 | ↓ ✓ |
| frame time max, ms | 160.6 | 41.2 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 18.46 | 18.07 |  |
| pose (PnP) stage p95, ms | 0.87 | 0.69 | ↓ ✓ |
| mapping stage p95, ms | 9.89 | 8.38 | ↓ ✓ |
| relocalisation stage p95, ms | 10.35 | 8.90 | ↓ ✓ |
| local BA time p50, ms | 5.26 | 4.18 | ↓ ✓ |
| local BA time p95, ms | 13.47 | 12.92 |  |
| local BA time max, ms | 20.35 | 15.04 | ↓ ✓ |
| throughput, fps | 48 | 61 | ↑ ✓ |
| heap max, MB | 120 | 130 | ↑ ✗ |
| landmarks max | 610 | 606 |  |
| map size est., KB | 129 | 128 |  |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.5 | 1.3 | ↓ ✓ |
| ATE max, cm | 4.6 | 3.8 | ↓ ✓ |
| ATE without marker rms, cm | 1.6 | 1.4 | ↓ ✓ |
| rotation error mean, ° | 0.22 | 0.21 |  |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 93 | 93 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 1.20 | 1.20 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 20.9 | 14.5 | ↓ ✓ |
| frame time p95, ms | 30.7 | 24.9 | ↓ ✓ |
| frame time max, ms | 41.0 | 36.1 | ↓ ✓ |
| local BA calls | 24 | 23 |  |
| KLT stage p95, ms | 19.20 | 16.82 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.15 | 0.70 | ↓ ✓ |
| mapping stage p95, ms | 9.11 | 7.07 | ↓ ✓ |
| relocalisation stage p95, ms | 5.17 | 3.17 | ↓ ✓ |
| local BA time p50, ms | 4.77 | 3.49 | ↓ ✓ |
| local BA time p95, ms | 12.22 | 11.56 | ↓ ✓ |
| local BA time max, ms | 15.06 | 13.73 | ↓ ✓ |
| throughput, fps | 50 | 67 | ↑ ✓ |
| heap max, MB | 125 | 134 | ↑ ✗ |
| landmarks max | 604 | 607 |  |
| map size est., KB | 127 | 128 |  |

## twin-walls

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 9.4 | 11.2 | ↑ ✗ |
| ATE max, cm | 15.3 | 17.8 | ↑ ✗ |
| ATE without marker rms, cm | 9.9 | 11.9 | ↑ ✗ |
| rotation error mean, ° | 0.48 | 0.62 | ↑ ✗ |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 22.6 | 15.1 | ↓ ✓ |
| frame time p95, ms | 33.8 | 25.8 | ↓ ✓ |
| frame time max, ms | 57.2 | 41.6 | ↓ ✓ |
| local BA calls | 52 | 52 |  |
| KLT stage p95, ms | 18.75 | 15.99 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.51 | 1.40 | ↓ ✓ |
| mapping stage p95, ms | 14.10 | 11.61 | ↓ ✓ |
| relocalisation stage p95, ms | 0.38 | 0.28 | ↓ ✓ |
| local BA time p50, ms | 7.83 | 6.54 | ↓ ✓ |
| local BA time p95, ms | 18.64 | 12.68 | ↓ ✓ |
| local BA time max, ms | 20.53 | 15.87 | ↓ ✓ |
| throughput, fps | 44 | 61 | ↑ ✓ |
| heap max, MB | 146 | 130 | ↓ ✓ |
| landmarks max | 1110 | 1096 |  |
| map size est., KB | 234 | 231 |  |

## wrong-marker

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | — | — |  |
| ATE max, cm | — | — |  |
| ATE without marker rms, cm | — | — |  |
| rotation error mean, ° | — | — |  |
| drift: end error w/o marker, cm | — | — |  |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | — | — |  |
| coverage, % | 0 | 0 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 0.2 | 0.1 | ↓ ✓ |
| frame time p95, ms | 0.3 | 0.2 | ↓ ✓ |
| frame time max, ms | 0.3 | 0.3 |  |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.00 | 0.00 |  |
| pose (PnP) stage p95, ms | 0.00 | 0.00 |  |
| mapping stage p95, ms | 0.00 | 0.00 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 5126 | 6130 | ↑ ✓ |
| heap max, MB | 123 | 129 |  |
| landmarks max | 0 | 0 |  |
| map size est., KB | 0 | 0 |  |

## moved-marker

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.1 | 1.1 |  |
| ATE max, cm | 2.7 | 2.6 |  |
| ATE without marker rms, cm | 1.1 | 1.1 |  |
| rotation error mean, ° | 0.19 | 0.19 |  |
| drift: end error w/o marker, cm | 0.9 | 0.1 | ↓ ✓ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 0.0 | 0.1 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 20.4 | 14.7 | ↓ ✓ |
| frame time p95, ms | 33.1 | 22.8 | ↓ ✓ |
| frame time max, ms | 51.4 | 36.9 | ↓ ✓ |
| local BA calls | 29 | 26 | ↓ ✗ |
| KLT stage p95, ms | 19.50 | 14.63 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.34 | 1.14 | ↓ ✓ |
| mapping stage p95, ms | 9.91 | 8.31 | ↓ ✓ |
| relocalisation stage p95, ms | 0.19 | 0.12 | ↓ ✓ |
| local BA time p50, ms | 5.29 | 4.89 | ↓ ✓ |
| local BA time p95, ms | 14.12 | 9.58 | ↓ ✓ |
| local BA time max, ms | 19.38 | 10.15 | ↓ ✓ |
| throughput, fps | 48 | 64 | ↑ ✓ |
| heap max, MB | 123 | 126 |  |
| landmarks max | 598 | 597 |  |
| map size est., KB | 126 | 126 |  |

