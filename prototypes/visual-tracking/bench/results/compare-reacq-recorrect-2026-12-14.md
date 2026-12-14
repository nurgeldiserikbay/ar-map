# Сравнение: before → after (СИНТЕТИКА)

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
| frame time p50, ms | 21.7 | 15.0 | ↓ ✓ |
| frame time p95, ms | 42.8 | 33.1 | ↓ ✓ |
| frame time max, ms | 128.2 | 90.0 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 21.10 | 15.23 | ↓ ✓ |
| pose (PnP) stage p95, ms | 2.41 | 1.61 | ↓ ✓ |
| mapping stage p95, ms | 13.12 | 9.78 | ↓ ✓ |
| relocalisation stage p95, ms | 0.27 | 0.21 | ↓ ✓ |
| local BA time p50, ms | 23.04 | 21.98 |  |
| local BA time p95, ms | 91.53 | 74.23 | ↓ ✓ |
| local BA time max, ms | 109.59 | 75.23 | ↓ ✓ |
| throughput, fps | 42 | 56 | ↑ ✓ |
| heap max, MB | 131 | 131 |  |
| landmarks max | 588 | 588 |  |
| map size est., KB | 124 | 124 |  |

## walk-3m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.3 | 2.4 | ↑ ✗ |
| ATE max, cm | 4.0 | 4.1 |  |
| ATE without marker rms, cm | 2.5 | 2.5 |  |
| rotation error mean, ° | 0.31 | 0.37 | ↑ ✗ |
| drift: end error w/o marker, cm | 3.8 | 3.8 |  |
| drift: error per metre, % | 0.6 | 0.6 |  |
| tracked w/o marker, s | 27.9 | 27.9 |  |
| coverage, % | 98 | 98 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.60 | 0.60 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 17.4 | 14.9 | ↓ ✓ |
| frame time p95, ms | 29.5 | 24.0 | ↓ ✓ |
| frame time max, ms | 86.2 | 72.6 | ↓ ✓ |
| local BA calls | 66 | 66 |  |
| KLT stage p95, ms | 18.87 | 14.28 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.90 | 1.47 | ↓ ✓ |
| mapping stage p95, ms | 9.83 | 9.19 | ↓ ✓ |
| relocalisation stage p95, ms | 7.16 | 6.69 | ↓ ✓ |
| local BA time p50, ms | 6.56 | 6.01 | ↓ ✓ |
| local BA time p95, ms | 30.98 | 12.32 | ↓ ✓ |
| local BA time max, ms | 63.73 | 55.97 | ↓ ✓ |
| throughput, fps | 52 | 62 | ↑ ✓ |
| heap max, MB | 139 | 157 | ↑ ✗ |
| landmarks max | 1195 | 1222 |  |
| map size est., KB | 252 | 258 |  |

## pure-rotation

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.9 | 0.9 |  |
| ATE max, cm | 3.7 | 3.7 |  |
| ATE without marker rms, cm | 1.0 | 1.0 |  |
| rotation error mean, ° | 0.19 | 0.19 |  |
| drift: end error w/o marker, cm | 0.2 | 0.2 |  |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 2.0 | 2.0 |  |
| coverage, % | 57 | 57 |  |
| losses | 2 | 2 |  |
| recovery time mean, s | 3.33 | 3.33 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.9 | 11.9 | ↓ ✓ |
| frame time p95, ms | 23.2 | 17.7 | ↓ ✓ |
| frame time max, ms | 39.8 | 30.2 | ↓ ✓ |
| local BA calls | 2 | 2 |  |
| KLT stage p95, ms | 17.19 | 12.14 | ↓ ✓ |
| pose (PnP) stage p95, ms | 0.82 | 0.51 | ↓ ✓ |
| mapping stage p95, ms | 4.48 | 4.23 | ↓ ✓ |
| relocalisation stage p95, ms | 12.77 | 9.57 | ↓ ✓ |
| local BA time p50, ms | 1.04 | 1.01 |  |
| local BA time p95, ms | 1.51 | 1.04 | ↓ ✓ |
| local BA time max, ms | 1.51 | 1.04 | ↓ ✓ |
| throughput, fps | 82 | 97 | ↑ ✓ |
| heap max, MB | 138 | 151 | ↑ ✗ |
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
| frame time p50, ms | 16.1 | 14.4 | ↓ ✓ |
| frame time p95, ms | 26.8 | 22.8 | ↓ ✓ |
| frame time max, ms | 55.4 | 50.9 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 18.02 | 14.10 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.75 | 1.55 | ↓ ✓ |
| mapping stage p95, ms | 7.72 | 6.71 | ↓ ✓ |
| relocalisation stage p95, ms | 0.21 | 0.22 | ↑ ✗ |
| local BA time p50, ms | 5.09 | 5.35 | ↑ ✗ |
| local BA time p95, ms | 18.47 | 18.86 |  |
| local BA time max, ms | 38.53 | 36.24 | ↓ ✓ |
| throughput, fps | 56 | 65 | ↑ ✓ |
| heap max, MB | 132 | 110 | ↓ ✓ |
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
| frame time p50, ms | 0.2 | 0.2 | ↓ ✓ |
| frame time p95, ms | 5.1 | 4.5 | ↓ ✓ |
| frame time max, ms | 7.5 | 8.5 | ↑ ✗ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 1.23 | 1.05 | ↓ ✓ |
| pose (PnP) stage p95, ms | 0.13 | 0.12 | ↓ ✓ |
| mapping stage p95, ms | 3.47 | 3.32 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 587 | 644 | ↑ ✓ |
| heap max, MB | 119 | 114 |  |
| landmarks max | 28 | 28 |  |
| map size est., KB | 6 | 6 |  |

## motion-blur

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.1 | 4.1 |  |
| ATE max, cm | 10.3 | 10.3 |  |
| ATE without marker rms, cm | 5.3 | 5.3 |  |
| rotation error mean, ° | 0.30 | 0.30 |  |
| drift: end error w/o marker, cm | 1.3 | 1.3 |  |
| drift: error per metre, % | 1.1 | 1.1 |  |
| tracked w/o marker, s | 4.8 | 4.8 |  |
| coverage, % | 95 | 95 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.90 | 0.90 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.5 | 13.9 |  |
| frame time p95, ms | 25.9 | 23.1 | ↓ ✓ |
| frame time max, ms | 43.4 | 33.0 | ↓ ✓ |
| local BA calls | 11 | 11 |  |
| KLT stage p95, ms | 18.15 | 15.57 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.35 | 1.13 | ↓ ✓ |
| mapping stage p95, ms | 7.09 | 5.75 | ↓ ✓ |
| relocalisation stage p95, ms | 0.16 | 0.19 | ↑ ✗ |
| local BA time p50, ms | 6.48 | 7.61 | ↑ ✗ |
| local BA time p95, ms | 12.74 | 14.60 | ↑ ✗ |
| local BA time max, ms | 12.74 | 14.60 | ↑ ✗ |
| throughput, fps | 65 | 73 | ↑ ✓ |
| heap max, MB | 140 | 153 | ↑ ✗ |
| landmarks max | 516 | 516 |  |
| map size est., KB | 109 | 109 |  |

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
| frame time p50, ms | 17.6 | 14.5 | ↓ ✓ |
| frame time p95, ms | 29.4 | 22.3 | ↓ ✓ |
| frame time max, ms | 41.1 | 30.4 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 19.18 | 13.46 | ↓ ✓ |
| pose (PnP) stage p95, ms | 2.10 | 1.49 | ↓ ✓ |
| mapping stage p95, ms | 8.46 | 7.25 | ↓ ✓ |
| relocalisation stage p95, ms | 0.23 | 0.20 | ↓ ✓ |
| local BA time p50, ms | 5.44 | 4.64 | ↓ ✓ |
| local BA time p95, ms | 16.34 | 10.94 | ↓ ✓ |
| local BA time max, ms | 16.98 | 13.03 | ↓ ✓ |
| throughput, fps | 53 | 66 | ↑ ✓ |
| heap max, MB | 141 | 159 | ↑ ✗ |
| landmarks max | 609 | 609 |  |
| map size est., KB | 128 | 128 |  |

## interruption

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 3.6 | 3.6 |  |
| ATE max, cm | 17.5 | 17.5 |  |
| ATE without marker rms, cm | 4.7 | 4.7 |  |
| rotation error mean, ° | 0.36 | 0.36 |  |
| drift: end error w/o marker, cm | 0.2 | 0.2 |  |
| drift: error per metre, % | 0.1 | 0.1 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.4 | 13.6 | ↓ ✓ |
| frame time p95, ms | 26.9 | 21.3 | ↓ ✓ |
| frame time max, ms | 52.1 | 31.8 | ↓ ✓ |
| local BA calls | 9 | 9 |  |
| KLT stage p95, ms | 19.52 | 14.46 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.68 | 1.37 | ↓ ✓ |
| mapping stage p95, ms | 7.23 | 4.91 | ↓ ✓ |
| relocalisation stage p95, ms | 0.24 | 0.18 | ↓ ✓ |
| local BA time p50, ms | 4.90 | 5.31 | ↑ ✗ |
| local BA time p95, ms | 11.89 | 14.79 | ↑ ✗ |
| local BA time max, ms | 11.89 | 14.79 | ↑ ✗ |
| throughput, fps | 60 | 73 | ↑ ✓ |
| heap max, MB | 151 | 131 | ↓ ✓ |
| landmarks max | 511 | 511 |  |
| map size est., KB | 108 | 108 |  |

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
| frame time p50, ms | 16.2 | 14.8 | ↓ ✓ |
| frame time p95, ms | 28.0 | 25.0 | ↓ ✓ |
| frame time max, ms | 56.1 | 42.9 | ↓ ✓ |
| local BA calls | 24 | 24 |  |
| KLT stage p95, ms | 19.85 | 17.14 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.95 | 1.63 | ↓ ✓ |
| mapping stage p95, ms | 7.81 | 7.26 | ↓ ✓ |
| relocalisation stage p95, ms | 0.24 | 0.21 | ↓ ✓ |
| local BA time p50, ms | 4.85 | 4.01 | ↓ ✓ |
| local BA time p95, ms | 14.58 | 13.94 |  |
| local BA time max, ms | 15.80 | 15.29 |  |
| throughput, fps | 56 | 63 | ↑ ✓ |
| heap max, MB | 156 | 122 | ↓ ✓ |
| landmarks max | 600 | 600 |  |
| map size est., KB | 127 | 127 |  |

## room-loop

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.7 | 4.7 |  |
| ATE max, cm | 11.0 | 11.0 |  |
| ATE without marker rms, cm | 5.3 | 5.3 |  |
| rotation error mean, ° | 1.02 | 1.02 |  |
| drift: end error w/o marker, cm | 1.9 | 1.9 |  |
| drift: error per metre, % | 0.2 | 0.2 |  |
| tracked w/o marker, s | 27.6 | 27.6 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.9 | 16.5 |  |
| frame time p95, ms | 30.5 | 33.4 | ↑ ✗ |
| frame time max, ms | 48.0 | 62.7 | ↑ ✗ |
| local BA calls | 94 | 94 |  |
| KLT stage p95, ms | 16.93 | 18.94 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.96 | 2.25 | ↑ ✗ |
| mapping stage p95, ms | 11.40 | 11.30 |  |
| relocalisation stage p95, ms | 9.69 | 9.60 |  |
| local BA time p50, ms | 6.01 | 5.90 |  |
| local BA time p95, ms | 10.47 | 10.70 |  |
| local BA time max, ms | 25.31 | 23.49 | ↓ ✓ |
| throughput, fps | 56 | 53 | ↓ ✗ |
| heap max, MB | 175 | 158 | ↓ ✓ |
| landmarks max | 1186 | 1186 |  |
| map size est., KB | 250 | 250 |  |

## room-scan

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.3 | 2.3 |  |
| ATE max, cm | 4.2 | 4.2 |  |
| ATE without marker rms, cm | 2.4 | 2.4 |  |
| rotation error mean, ° | 0.33 | 0.34 |  |
| drift: end error w/o marker, cm | 3.3 | 3.3 |  |
| drift: error per metre, % | 0.3 | 0.3 |  |
| tracked w/o marker, s | 53.1 | 53.1 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.6 | 15.9 | ↑ ✗ |
| frame time p95, ms | 40.0 | 45.5 | ↑ ✗ |
| frame time max, ms | 63.0 | 72.8 | ↑ ✗ |
| local BA calls | 101 | 101 |  |
| KLT stage p95, ms | 14.10 | 18.41 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.68 | 1.89 | ↑ ✗ |
| mapping stage p95, ms | 8.48 | 9.42 | ↑ ✗ |
| relocalisation stage p95, ms | 24.94 | 29.10 | ↑ ✗ |
| local BA time p50, ms | 6.18 | 6.91 | ↑ ✗ |
| local BA time p95, ms | 12.30 | 14.59 | ↑ ✗ |
| local BA time max, ms | 14.80 | 16.84 | ↑ ✗ |
| throughput, fps | 57 | 51 | ↓ ✗ |
| heap max, MB | 170 | 161 | ↓ ✓ |
| landmarks max | 1447 | 1459 |  |
| map size est., KB | 305 | 308 |  |

## large-area

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 6.9 | 7.4 | ↑ ✗ |
| ATE max, cm | 13.4 | 15.3 | ↑ ✗ |
| ATE without marker rms, cm | 7.4 | 8.0 | ↑ ✗ |
| rotation error mean, ° | 0.73 | 0.83 | ↑ ✗ |
| drift: end error w/o marker, cm | 10.3 | 10.3 |  |
| drift: error per metre, % | 0.7 | 0.7 |  |
| tracked w/o marker, s | 32.5 | 32.5 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 16.0 | 16.9 | ↑ ✗ |
| frame time p95, ms | 30.8 | 33.2 | ↑ ✗ |
| frame time max, ms | 61.7 | 61.4 |  |
| local BA calls | 153 | 153 |  |
| KLT stage p95, ms | 15.80 | 18.65 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.67 | 1.82 | ↑ ✗ |
| mapping stage p95, ms | 10.88 | 11.07 |  |
| relocalisation stage p95, ms | 10.03 | 11.50 | ↑ ✗ |
| local BA time p50, ms | 5.14 | 5.25 |  |
| local BA time p95, ms | 10.40 | 10.60 |  |
| local BA time max, ms | 17.44 | 15.38 | ↓ ✓ |
| throughput, fps | 55 | 52 | ↓ ✗ |
| heap max, MB | 160 | 176 | ↑ ✗ |
| landmarks max | 1538 | 1706 | ↑ ✓ |
| map size est., KB | 324 | 360 | ↑ ✗ |

## street

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 13.6 | 13.6 |  |
| ATE max, cm | 34.2 | 34.2 |  |
| ATE without marker rms, cm | 14.9 | 14.9 |  |
| rotation error mean, ° | 1.12 | 1.11 |  |
| drift: end error w/o marker, cm | 17.0 | 17.0 |  |
| drift: error per metre, % | 0.6 | 0.6 |  |
| tracked w/o marker, s | 38.9 | 38.9 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 17.8 | 16.3 | ↓ ✓ |
| frame time p95, ms | 33.7 | 28.6 | ↓ ✓ |
| frame time max, ms | 74.8 | 63.6 | ↓ ✓ |
| local BA calls | 239 | 239 |  |
| KLT stage p95, ms | 19.31 | 14.83 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.66 | 1.44 | ↓ ✓ |
| mapping stage p95, ms | 13.04 | 11.23 | ↓ ✓ |
| relocalisation stage p95, ms | 5.61 | 5.68 |  |
| local BA time p50, ms | 5.03 | 4.60 | ↓ ✓ |
| local BA time p95, ms | 11.65 | 8.89 | ↓ ✓ |
| local BA time max, ms | 45.49 | 16.28 | ↓ ✓ |
| throughput, fps | 50 | 55 | ↑ ✓ |
| heap max, MB | 159 | 171 | ↑ ✗ |
| landmarks max | 2370 | 2358 |  |
| map size est., KB | 500 | 497 |  |

## fast-turn

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 2.2 |  |
| ATE max, cm | 7.1 | 7.1 |  |
| ATE without marker rms, cm | 2.8 | 2.8 |  |
| rotation error mean, ° | 0.27 | 0.27 |  |
| drift: end error w/o marker, cm | 0.8 | 0.8 |  |
| drift: error per metre, % | 0.8 | 0.8 |  |
| tracked w/o marker, s | 4.7 | 4.7 |  |
| coverage, % | 96 | 96 |  |
| losses | 2 | 2 |  |
| recovery time mean, s | 0.40 | 0.40 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.9 | 13.8 | ↓ ✓ |
| frame time p95, ms | 27.0 | 22.7 | ↓ ✓ |
| frame time max, ms | 34.5 | 31.4 | ↓ ✓ |
| local BA calls | 11 | 11 |  |
| KLT stage p95, ms | 18.72 | 15.06 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.49 | 1.51 |  |
| mapping stage p95, ms | 7.12 | 5.68 | ↓ ✓ |
| relocalisation stage p95, ms | 8.40 | 7.43 | ↓ ✓ |
| local BA time p50, ms | 6.82 | 5.01 | ↓ ✓ |
| local BA time p95, ms | 15.14 | 15.24 |  |
| local BA time max, ms | 15.14 | 15.24 |  |
| throughput, fps | 70 | 82 | ↑ ✓ |
| heap max, MB | 157 | 128 | ↓ ✓ |
| landmarks max | 516 | 516 |  |
| map size est., KB | 109 | 109 |  |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 3.1 | 3.1 |  |
| ATE max, cm | 7.3 | 7.3 |  |
| ATE without marker rms, cm | 4.0 | 4.0 |  |
| rotation error mean, ° | 0.30 | 0.30 |  |
| drift: end error w/o marker, cm | 0.9 | 0.9 |  |
| drift: error per metre, % | 0.8 | 0.8 |  |
| tracked w/o marker, s | 4.5 | 4.5 |  |
| coverage, % | 93 | 93 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 1.20 | 1.20 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 13.4 | 13.6 |  |
| frame time p95, ms | 22.0 | 21.9 |  |
| frame time max, ms | 32.1 | 32.3 |  |
| local BA calls | 10 | 10 |  |
| KLT stage p95, ms | 14.84 | 14.01 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.48 | 1.34 | ↓ ✓ |
| mapping stage p95, ms | 5.81 | 5.99 |  |
| relocalisation stage p95, ms | 3.09 | 3.03 |  |
| local BA time p50, ms | 4.87 | 6.38 | ↑ ✗ |
| local BA time p95, ms | 14.32 | 12.10 | ↓ ✓ |
| local BA time max, ms | 14.32 | 12.10 | ↓ ✓ |
| throughput, fps | 76 | 76 |  |
| heap max, MB | 146 | 132 | ↓ ✓ |
| landmarks max | 555 | 555 |  |
| map size est., KB | 117 | 117 |  |

## twin-walls

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 20.2 | 20.1 |  |
| ATE max, cm | 32.2 | 32.2 |  |
| ATE without marker rms, cm | 23.6 | 23.6 |  |
| rotation error mean, ° | 1.80 | 1.61 | ↓ ✓ |
| drift: end error w/o marker, cm | 15.0 | 15.0 |  |
| drift: error per metre, % | 2.9 | 2.9 |  |
| tracked w/o marker, s | 21.4 | 21.4 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.9 | 16.5 |  |
| frame time p95, ms | 29.8 | 29.0 |  |
| frame time max, ms | 57.2 | 58.8 |  |
| local BA calls | 43 | 43 |  |
| KLT stage p95, ms | 18.37 | 18.94 |  |
| pose (PnP) stage p95, ms | 2.13 | 1.92 | ↓ ✓ |
| mapping stage p95, ms | 12.03 | 12.54 |  |
| relocalisation stage p95, ms | 0.29 | 0.29 |  |
| local BA time p50, ms | 9.42 | 9.97 | ↑ ✗ |
| local BA time p95, ms | 19.86 | 16.01 | ↓ ✓ |
| local BA time max, ms | 24.93 | 18.02 | ↓ ✓ |
| throughput, fps | 55 | 53 |  |
| heap max, MB | 141 | 154 | ↑ ✗ |
| landmarks max | 1282 | 1170 | ↓ ✗ |
| map size est., KB | 270 | 247 | ↓ ✓ |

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
| frame time p95, ms | 0.3 | 0.3 |  |
| frame time max, ms | 1.5 | 0.3 | ↓ ✓ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.00 | 0.00 |  |
| pose (PnP) stage p95, ms | 0.00 | 0.00 |  |
| mapping stage p95, ms | 0.00 | 0.00 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 5450 | 4713 | ↓ ✗ |
| heap max, MB | 137 | 139 |  |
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
| frame time p50, ms | 15.6 | 21.1 | ↑ ✗ |
| frame time p95, ms | 26.0 | 29.2 | ↑ ✗ |
| frame time max, ms | 53.7 | 49.3 | ↓ ✓ |
| local BA calls | 10 | 10 |  |
| KLT stage p95, ms | 18.32 | 20.50 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.75 | 2.02 | ↑ ✗ |
| mapping stage p95, ms | 7.10 | 7.49 | ↑ ✗ |
| relocalisation stage p95, ms | 0.10 | 0.11 | ↑ ✗ |
| local BA time p50, ms | 8.91 | 11.16 | ↑ ✗ |
| local BA time p95, ms | 28.89 | 24.86 | ↓ ✓ |
| local BA time max, ms | 28.89 | 24.86 | ↓ ✓ |
| throughput, fps | 59 | 47 | ↓ ✗ |
| heap max, MB | 142 | 141 |  |
| landmarks max | 599 | 599 |  |
| map size est., KB | 126 | 126 |  |

