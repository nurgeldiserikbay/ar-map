# Сравнение: scale1 → multiscale (СИНТЕТИКА)

Значение «до» → «после». Стрелка ↓/↑ — изменение больше 5 %, в лучшую (✓) или худшую (✗) сторону. Время кадра сравнимо, только если оба прогона сделаны на одной машине.

## walk-1m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.7 | 0.7 |  |
| ATE max, cm | 1.8 | 1.8 |  |
| ATE without marker rms, cm | 0.7 | 0.7 |  |
| rotation error mean, ° | 0.12 | 0.12 |  |
| drift: end error w/o marker, cm | 0.3 | 0.3 |  |
| drift: error per metre, % | 0.1 | 0.1 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 18.6 | 19.4 |  |
| frame time p95, ms | 37.1 | 41.1 | ↑ ✗ |
| frame time max, ms | 132.4 | 118.6 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 20.63 | 22.45 | ↑ ✗ |
| pose (PnP) stage p95, ms | 2.17 | 2.42 | ↑ ✗ |
| mapping stage p95, ms | 10.39 | 11.22 | ↑ ✗ |
| relocalisation stage p95, ms | 0.34 | 0.34 |  |
| local BA time p50, ms | 10.27 | 21.27 | ↑ ✗ |
| local BA time p95, ms | 81.21 | 85.57 | ↑ ✗ |
| local BA time max, ms | 109.68 | 100.17 | ↓ ✓ |
| throughput, fps | 47 | 44 | ↓ ✗ |
| heap max, MB | 136 | 132 |  |
| landmarks max | 588 | 588 |  |
| map size est., KB | 124 | 124 |  |

## walk-3m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.3 | 2.3 |  |
| ATE max, cm | 4.0 | 4.0 |  |
| ATE without marker rms, cm | 2.5 | 2.5 |  |
| rotation error mean, ° | 0.31 | 0.32 |  |
| drift: end error w/o marker, cm | 3.8 | 3.8 |  |
| drift: error per metre, % | 0.6 | 0.6 |  |
| tracked w/o marker, s | 27.9 | 27.9 |  |
| coverage, % | 98 | 99 |  |
| losses | 1 | 2 | ↑ ✗ |
| recovery time mean, s | 0.60 | 0.15 | ↓ ✓ |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 18.9 | 19.6 |  |
| frame time p95, ms | 30.4 | 31.8 |  |
| frame time max, ms | 79.0 | 167.7 | ↑ ✗ |
| local BA calls | 66 | 64 |  |
| KLT stage p95, ms | 18.87 | 19.33 |  |
| pose (PnP) stage p95, ms | 1.93 | 2.11 | ↑ ✗ |
| mapping stage p95, ms | 10.99 | 11.10 |  |
| relocalisation stage p95, ms | 5.86 | 0.70 | ↓ ✓ |
| local BA time p50, ms | 7.79 | 7.78 |  |
| local BA time p95, ms | 14.04 | 19.92 | ↑ ✗ |
| local BA time max, ms | 52.35 | 51.02 |  |
| throughput, fps | 51 | 49 |  |
| heap max, MB | 136 | 134 |  |
| landmarks max | 1195 | 1183 |  |
| map size est., KB | 252 | 250 |  |

## pure-rotation

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.9 | 1.2 | ↑ ✗ |
| ATE max, cm | 3.7 | 4.6 | ↑ ✗ |
| ATE without marker rms, cm | 1.0 | 1.6 | ↑ ✗ |
| rotation error mean, ° | 0.19 | 0.20 |  |
| drift: end error w/o marker, cm | 0.2 | 0.2 |  |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 2.0 | 2.0 |  |
| coverage, % | 57 | 61 | ↑ ✓ |
| losses | 2 | 2 |  |
| recovery time mean, s | 3.33 | 3.05 | ↓ ✓ |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 13.0 | 18.5 | ↑ ✗ |
| frame time p95, ms | 25.2 | 70.4 | ↑ ✗ |
| frame time max, ms | 36.5 | 102.2 | ↑ ✗ |
| local BA calls | 2 | 2 |  |
| KLT stage p95, ms | 18.13 | 18.20 |  |
| pose (PnP) stage p95, ms | 0.87 | 0.84 |  |
| mapping stage p95, ms | 6.24 | 5.22 | ↓ ✓ |
| relocalisation stage p95, ms | 11.42 | 62.79 | ↑ ✗ |
| local BA time p50, ms | 4.02 | 1.57 | ↓ ✓ |
| local BA time p95, ms | 5.66 | 1.70 | ↓ ✓ |
| local BA time max, ms | 5.66 | 1.70 | ↓ ✓ |
| throughput, fps | 78 | 41 | ↓ ✗ |
| heap max, MB | 133 | 131 |  |
| landmarks max | 175 | 175 |  |
| map size est., KB | 37 | 37 |  |

## floor-only

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.7 | 0.7 |  |
| ATE max, cm | 1.8 | 1.8 |  |
| ATE without marker rms, cm | 0.9 | 0.9 |  |
| rotation error mean, ° | 0.16 | 0.16 |  |
| drift: end error w/o marker, cm | 1.0 | 1.0 |  |
| drift: error per metre, % | 0.4 | 0.4 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 18.0 | 17.4 |  |
| frame time p95, ms | 29.8 | 27.9 | ↓ ✓ |
| frame time max, ms | 60.6 | 85.3 | ↑ ✗ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 19.87 | 18.15 | ↓ ✓ |
| pose (PnP) stage p95, ms | 2.00 | 1.95 |  |
| mapping stage p95, ms | 8.66 | 7.38 | ↓ ✓ |
| relocalisation stage p95, ms | 0.31 | 0.40 | ↑ ✗ |
| local BA time p50, ms | 7.61 | 8.09 | ↑ ✗ |
| local BA time p95, ms | 29.97 | 33.53 | ↑ ✗ |
| local BA time max, ms | 33.61 | 67.83 | ↑ ✗ |
| throughput, fps | 54 | 53 |  |
| heap max, MB | 122 | 130 | ↑ ✗ |
| landmarks max | 608 | 608 |  |
| map size est., KB | 128 | 128 |  |

## low-texture

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.0 | 2.0 |  |
| ATE max, cm | 8.9 | 8.9 |  |
| ATE without marker rms, cm | — | — |  |
| rotation error mean, ° | 0.47 | 0.47 |  |
| drift: end error w/o marker, cm | — | — |  |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | — | — |  |
| coverage, % | 39 | 39 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 11.05 | 11.05 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 0.3 | 0.3 |  |
| frame time p95, ms | 5.5 | 5.7 |  |
| frame time max, ms | 9.7 | 11.5 | ↑ ✗ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 1.31 | 1.34 |  |
| pose (PnP) stage p95, ms | 0.14 | 0.18 | ↑ ✗ |
| mapping stage p95, ms | 3.53 | 3.75 | ↑ ✗ |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 551 | 516 | ↓ ✗ |
| heap max, MB | 76 | 94 | ↑ ✗ |
| landmarks max | 28 | 28 |  |
| map size est., KB | 6 | 6 |  |

## motion-blur

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.2 | 2.6 | ↓ ✓ |
| ATE max, cm | 11.1 | 5.8 | ↓ ✓ |
| ATE without marker rms, cm | 5.4 | 3.4 | ↓ ✓ |
| rotation error mean, ° | 0.31 | 0.24 | ↓ ✓ |
| drift: end error w/o marker, cm | 1.3 | 1.3 |  |
| drift: error per metre, % | 1.1 | 1.1 |  |
| tracked w/o marker, s | 4.8 | 4.8 |  |
| coverage, % | 95 | 95 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.90 | 0.90 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 16.8 | 18.7 | ↑ ✗ |
| frame time p95, ms | 26.8 | 32.1 | ↑ ✗ |
| frame time max, ms | 48.5 | 77.5 | ↑ ✗ |
| local BA calls | 11 | 11 |  |
| KLT stage p95, ms | 18.63 | 21.62 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.20 | 1.73 | ↑ ✗ |
| mapping stage p95, ms | 6.45 | 8.02 | ↑ ✗ |
| relocalisation stage p95, ms | 0.36 | 0.23 | ↓ ✓ |
| local BA time p50, ms | 6.81 | 9.71 | ↑ ✗ |
| local BA time p95, ms | 19.62 | 14.56 | ↓ ✓ |
| local BA time max, ms | 19.62 | 14.56 | ↓ ✓ |
| throughput, fps | 60 | 52 | ↓ ✗ |
| heap max, MB | 123 | 144 | ↑ ✗ |
| landmarks max | 517 | 562 | ↑ ✓ |
| map size est., KB | 109 | 119 | ↑ ✗ |

## dynamic-object

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.9 | 0.9 |  |
| ATE max, cm | 1.9 | 1.9 |  |
| ATE without marker rms, cm | 1.0 | 1.0 |  |
| rotation error mean, ° | 0.32 | 0.32 |  |
| drift: end error w/o marker, cm | 1.9 | 1.9 |  |
| drift: error per metre, % | 0.8 | 0.8 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 20.3 | 20.2 |  |
| frame time p95, ms | 30.2 | 32.3 | ↑ ✗ |
| frame time max, ms | 51.3 | 48.1 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 22.06 | 18.79 | ↓ ✓ |
| pose (PnP) stage p95, ms | 2.27 | 2.60 | ↑ ✗ |
| mapping stage p95, ms | 8.45 | 8.68 |  |
| relocalisation stage p95, ms | 0.38 | 0.35 | ↓ ✓ |
| local BA time p50, ms | 8.40 | 6.97 | ↓ ✓ |
| local BA time p95, ms | 17.02 | 15.92 | ↓ ✓ |
| local BA time max, ms | 19.64 | 17.49 | ↓ ✓ |
| throughput, fps | 48 | 49 |  |
| heap max, MB | 141 | 140 |  |
| landmarks max | 609 | 609 |  |
| map size est., KB | 128 | 128 |  |

## interruption

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 3.6 | 1.9 | ↓ ✓ |
| ATE max, cm | 17.6 | 11.0 | ↓ ✓ |
| ATE without marker rms, cm | 4.7 | 2.4 | ↓ ✓ |
| rotation error mean, ° | 0.36 | 0.20 | ↓ ✓ |
| drift: end error w/o marker, cm | 0.2 | 0.8 | ↑ ✗ |
| drift: error per metre, % | 0.1 | 0.8 | ↑ ✗ |
| tracked w/o marker, s | 11.0 | 4.0 | ↓ ✗ |
| coverage, % | 100 | 99 |  |
| losses | 0 | 1 | ↑ ✗ |
| recovery time mean, s | — | 0.10 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 17.3 | 19.2 | ↑ ✗ |
| frame time p95, ms | 27.8 | 29.6 | ↑ ✗ |
| frame time max, ms | 45.4 | 89.7 | ↑ ✗ |
| local BA calls | 9 | 9 |  |
| KLT stage p95, ms | 20.13 | 19.41 |  |
| pose (PnP) stage p95, ms | 1.36 | 1.83 | ↑ ✗ |
| mapping stage p95, ms | 6.91 | 6.93 |  |
| relocalisation stage p95, ms | 0.40 | 0.32 | ↓ ✓ |
| local BA time p50, ms | 5.60 | 12.14 | ↑ ✗ |
| local BA time p95, ms | 18.14 | 14.95 | ↓ ✓ |
| local BA time max, ms | 18.14 | 14.95 | ↓ ✓ |
| throughput, fps | 55 | 51 | ↓ ✗ |
| heap max, MB | 111 | 144 | ↑ ✗ |
| landmarks max | 511 | 542 | ↑ ✓ |
| map size est., KB | 108 | 114 | ↑ ✗ |

## repeated-frames

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.3 | 1.3 |  |
| ATE max, cm | 2.5 | 2.5 |  |
| ATE without marker rms, cm | 1.6 | 1.6 |  |
| rotation error mean, ° | 0.30 | 0.30 |  |
| drift: end error w/o marker, cm | 1.4 | 1.4 |  |
| drift: error per metre, % | 0.7 | 0.7 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 17.7 | 17.6 |  |
| frame time p95, ms | 29.5 | 31.2 | ↑ ✗ |
| frame time max, ms | 88.7 | 49.2 | ↓ ✓ |
| local BA calls | 24 | 24 |  |
| KLT stage p95, ms | 19.71 | 22.62 | ↑ ✗ |
| pose (PnP) stage p95, ms | 2.28 | 1.78 | ↓ ✓ |
| mapping stage p95, ms | 9.21 | 9.48 |  |
| relocalisation stage p95, ms | 0.34 | 0.20 | ↓ ✓ |
| local BA time p50, ms | 7.65 | 6.55 | ↓ ✓ |
| local BA time p95, ms | 17.14 | 17.17 |  |
| local BA time max, ms | 17.20 | 17.44 |  |
| throughput, fps | 53 | 53 |  |
| heap max, MB | 142 | 139 |  |
| landmarks max | 600 | 600 |  |
| map size est., KB | 127 | 127 |  |

## room-loop

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 5.4 | 5.4 |  |
| ATE max, cm | 12.5 | 12.5 |  |
| ATE without marker rms, cm | 6.2 | 6.2 |  |
| rotation error mean, ° | 1.27 | 1.27 |  |
| drift: end error w/o marker, cm | 3.2 | 3.2 |  |
| drift: error per metre, % | 0.3 | 0.3 |  |
| tracked w/o marker, s | 27.6 | 27.6 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 21.0 | 21.2 |  |
| frame time p95, ms | 35.3 | 37.1 |  |
| frame time max, ms | 58.6 | 71.0 | ↑ ✗ |
| local BA calls | 93 | 93 |  |
| KLT stage p95, ms | 20.43 | 21.14 |  |
| pose (PnP) stage p95, ms | 2.55 | 2.60 |  |
| mapping stage p95, ms | 14.56 | 14.56 |  |
| relocalisation stage p95, ms | 8.62 | 8.96 |  |
| local BA time p50, ms | 7.73 | 7.71 |  |
| local BA time p95, ms | 14.82 | 15.46 |  |
| local BA time max, ms | 20.38 | 32.36 | ↑ ✗ |
| throughput, fps | 46 | 45 |  |
| heap max, MB | 148 | 144 |  |
| landmarks max | 1179 | 1179 |  |
| map size est., KB | 249 | 249 |  |

## large-area

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 6.2 | 6.2 |  |
| ATE max, cm | 10.5 | 10.5 |  |
| ATE without marker rms, cm | 6.7 | 6.7 |  |
| rotation error mean, ° | 0.77 | 0.77 |  |
| drift: end error w/o marker, cm | 8.4 | 8.4 |  |
| drift: error per metre, % | 0.6 | 0.6 |  |
| tracked w/o marker, s | 32.5 | 32.5 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 21.0 | 21.6 |  |
| frame time p95, ms | 35.8 | 34.0 | ↓ ✓ |
| frame time max, ms | 59.3 | 62.1 |  |
| local BA calls | 153 | 153 |  |
| KLT stage p95, ms | 23.10 | 21.31 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.86 | 1.88 |  |
| mapping stage p95, ms | 13.90 | 13.16 | ↓ ✓ |
| relocalisation stage p95, ms | 6.81 | 7.98 | ↑ ✗ |
| local BA time p50, ms | 6.75 | 6.23 | ↓ ✓ |
| local BA time p95, ms | 12.65 | 12.02 |  |
| local BA time max, ms | 20.15 | 17.42 | ↓ ✓ |
| throughput, fps | 46 | 46 |  |
| heap max, MB | 161 | 162 |  |
| landmarks max | 1421 | 1421 |  |
| map size est., KB | 300 | 300 |  |

## fast-turn

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 1.8 | ↓ ✓ |
| ATE max, cm | 7.1 | 10.4 | ↑ ✗ |
| ATE without marker rms, cm | 2.8 | 2.2 | ↓ ✓ |
| rotation error mean, ° | 0.27 | 0.19 | ↓ ✓ |
| drift: end error w/o marker, cm | 0.8 | 0.8 |  |
| drift: error per metre, % | 0.8 | 0.8 |  |
| tracked w/o marker, s | 4.7 | 4.7 |  |
| coverage, % | 96 | 97 |  |
| losses | 2 | 1 | ↓ ✓ |
| recovery time mean, s | 0.40 | 0.60 | ↑ ✗ |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.5 | 15.0 |  |
| frame time p95, ms | 26.8 | 28.9 | ↑ ✗ |
| frame time max, ms | 44.2 | 80.7 | ↑ ✗ |
| local BA calls | 11 | 11 |  |
| KLT stage p95, ms | 18.48 | 18.01 |  |
| pose (PnP) stage p95, ms | 2.03 | 1.43 | ↓ ✓ |
| mapping stage p95, ms | 7.04 | 6.73 |  |
| relocalisation stage p95, ms | 5.66 | 5.58 |  |
| local BA time p50, ms | 10.89 | 5.80 | ↓ ✓ |
| local BA time p95, ms | 19.41 | 16.75 | ↓ ✓ |
| local BA time max, ms | 19.41 | 16.75 | ↓ ✓ |
| throughput, fps | 71 | 65 | ↓ ✗ |
| heap max, MB | 136 | 140 |  |
| landmarks max | 516 | 505 |  |
| map size est., KB | 109 | 107 |  |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.7 | 1.4 | ↓ ✓ |
| ATE max, cm | 6.6 | 7.4 | ↑ ✗ |
| ATE without marker rms, cm | 3.5 | 1.7 | ↓ ✓ |
| rotation error mean, ° | 0.28 | 0.17 | ↓ ✓ |
| drift: end error w/o marker, cm | 0.9 | 0.9 |  |
| drift: error per metre, % | 0.8 | 0.8 |  |
| tracked w/o marker, s | 4.5 | 4.5 |  |
| coverage, % | 93 | 93 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 1.20 | 1.20 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 13.1 | 14.8 | ↑ ✗ |
| frame time p95, ms | 26.6 | 25.4 |  |
| frame time max, ms | 46.7 | 56.8 | ↑ ✗ |
| local BA calls | 10 | 15 | ↑ ✓ |
| KLT stage p95, ms | 18.40 | 17.44 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.88 | 1.51 | ↓ ✓ |
| mapping stage p95, ms | 6.43 | 6.52 |  |
| relocalisation stage p95, ms | 3.35 | 6.39 | ↑ ✗ |
| local BA time p50, ms | 4.09 | 3.52 | ↓ ✓ |
| local BA time p95, ms | 20.11 | 14.54 | ↓ ✓ |
| local BA time max, ms | 20.11 | 14.54 | ↓ ✓ |
| throughput, fps | 81 | 64 | ↓ ✗ |
| heap max, MB | 140 | 134 |  |
| landmarks max | 522 | 600 | ↑ ✓ |
| map size est., KB | 110 | 127 | ↑ ✗ |

## twin-walls

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 20.3 | 20.3 |  |
| ATE max, cm | 32.2 | 32.2 |  |
| ATE without marker rms, cm | 23.9 | 23.9 |  |
| rotation error mean, ° | 1.58 | 1.58 |  |
| drift: end error w/o marker, cm | 25.5 | 25.5 |  |
| drift: error per metre, % | 4.9 | 4.9 |  |
| tracked w/o marker, s | 21.4 | 21.4 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.2 | 15.9 |  |
| frame time p95, ms | 29.8 | 27.8 | ↓ ✓ |
| frame time max, ms | 55.5 | 45.2 | ↓ ✓ |
| local BA calls | 44 | 44 |  |
| KLT stage p95, ms | 18.30 | 18.33 |  |
| pose (PnP) stage p95, ms | 2.12 | 2.31 | ↑ ✗ |
| mapping stage p95, ms | 11.84 | 11.83 |  |
| relocalisation stage p95, ms | 0.35 | 0.41 | ↑ ✗ |
| local BA time p50, ms | 10.34 | 9.38 | ↓ ✓ |
| local BA time p95, ms | 17.99 | 17.47 |  |
| local BA time max, ms | 21.80 | 23.57 | ↑ ✗ |
| throughput, fps | 58 | 57 |  |
| heap max, MB | 132 | 145 | ↑ ✗ |
| landmarks max | 1120 | 1120 |  |
| map size est., KB | 236 | 236 |  |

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
| frame time p50, ms | 0.2 | 0.2 | ↑ ✗ |
| frame time p95, ms | 0.3 | 0.3 | ↓ ✓ |
| frame time max, ms | 0.8 | 0.3 | ↓ ✓ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.00 | 0.00 |  |
| pose (PnP) stage p95, ms | 0.00 | 0.00 |  |
| mapping stage p95, ms | 0.00 | 0.00 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 5047 | 5142 |  |
| heap max, MB | 143 | 163 | ↑ ✗ |
| landmarks max | 0 | 0 |  |
| map size est., KB | 0 | 0 |  |

## moved-marker

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.7 | 0.7 |  |
| ATE max, cm | 1.8 | 1.8 |  |
| ATE without marker rms, cm | 0.8 | 0.8 |  |
| rotation error mean, ° | 0.12 | 0.12 |  |
| drift: end error w/o marker, cm | 0.8 | 0.8 |  |
| drift: error per metre, % | 0.4 | 0.4 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 16.3 | 16.8 |  |
| frame time p95, ms | 26.6 | 28.9 | ↑ ✗ |
| frame time max, ms | 38.6 | 48.2 | ↑ ✗ |
| local BA calls | 10 | 10 |  |
| KLT stage p95, ms | 19.10 | 20.47 | ↑ ✗ |
| pose (PnP) stage p95, ms | 2.01 | 1.98 |  |
| mapping stage p95, ms | 6.71 | 7.81 | ↑ ✗ |
| relocalisation stage p95, ms | 0.11 | 0.14 | ↑ ✗ |
| local BA time p50, ms | 11.32 | 12.01 | ↑ ✗ |
| local BA time p95, ms | 22.12 | 23.18 |  |
| local BA time max, ms | 22.12 | 23.18 |  |
| throughput, fps | 57 | 55 |  |
| heap max, MB | 141 | 129 | ↓ ✓ |
| landmarks max | 599 | 599 |  |
| map size est., KB | 126 | 126 |  |

