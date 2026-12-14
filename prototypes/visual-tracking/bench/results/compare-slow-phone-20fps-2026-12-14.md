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
| frame time p50, ms | 17.8 | 21.7 | ↑ ✗ |
| frame time p95, ms | 38.8 | 42.8 | ↑ ✗ |
| frame time max, ms | 116.9 | 128.2 | ↑ ✗ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 20.54 | 21.10 |  |
| pose (PnP) stage p95, ms | 2.13 | 2.41 | ↑ ✗ |
| mapping stage p95, ms | 11.77 | 13.12 | ↑ ✗ |
| relocalisation stage p95, ms | 0.27 | 0.27 |  |
| local BA time p50, ms | 25.66 | 23.04 | ↓ ✓ |
| local BA time p95, ms | 89.64 | 91.53 |  |
| local BA time max, ms | 100.72 | 109.59 | ↑ ✗ |
| throughput, fps | 46 | 42 | ↓ ✗ |
| heap max, MB | 157 | 131 | ↓ ✓ |
| landmarks max | 588 | 588 |  |
| map size est., KB | 124 | 124 |  |

## walk-3m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.3 | 2.3 |  |
| ATE max, cm | 4.0 | 4.0 |  |
| ATE without marker rms, cm | 2.5 | 2.5 |  |
| rotation error mean, ° | 0.31 | 0.31 |  |
| drift: end error w/o marker, cm | 3.8 | 3.8 |  |
| drift: error per metre, % | 0.6 | 0.6 |  |
| tracked w/o marker, s | 27.9 | 27.9 |  |
| coverage, % | 98 | 98 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.60 | 0.60 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.5 | 17.4 | ↑ ✗ |
| frame time p95, ms | 27.3 | 29.5 | ↑ ✗ |
| frame time max, ms | 67.6 | 86.2 | ↑ ✗ |
| local BA calls | 66 | 66 |  |
| KLT stage p95, ms | 18.12 | 18.87 |  |
| pose (PnP) stage p95, ms | 1.65 | 1.90 | ↑ ✗ |
| mapping stage p95, ms | 10.28 | 9.83 |  |
| relocalisation stage p95, ms | 6.81 | 7.16 | ↑ ✗ |
| local BA time p50, ms | 6.86 | 6.56 |  |
| local BA time p95, ms | 14.34 | 30.98 | ↑ ✗ |
| local BA time max, ms | 51.31 | 63.73 | ↑ ✗ |
| throughput, fps | 57 | 52 | ↓ ✗ |
| heap max, MB | 145 | 139 |  |
| landmarks max | 1195 | 1195 |  |
| map size est., KB | 252 | 252 |  |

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
| frame time p50, ms | 12.3 | 12.9 |  |
| frame time p95, ms | 18.8 | 23.2 | ↑ ✗ |
| frame time max, ms | 36.7 | 39.8 | ↑ ✗ |
| local BA calls | 2 | 2 |  |
| KLT stage p95, ms | 14.62 | 17.19 | ↑ ✗ |
| pose (PnP) stage p95, ms | 0.72 | 0.82 | ↑ ✗ |
| mapping stage p95, ms | 4.32 | 4.48 |  |
| relocalisation stage p95, ms | 8.83 | 12.77 | ↑ ✗ |
| local BA time p50, ms | 1.01 | 1.04 |  |
| local BA time p95, ms | 1.02 | 1.51 | ↑ ✗ |
| local BA time max, ms | 1.02 | 1.51 | ↑ ✗ |
| throughput, fps | 95 | 82 | ↓ ✗ |
| heap max, MB | 148 | 138 | ↓ ✓ |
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
| frame time p50, ms | 14.6 | 16.1 | ↑ ✗ |
| frame time p95, ms | 25.3 | 26.8 | ↑ ✗ |
| frame time max, ms | 75.2 | 55.4 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 15.33 | 18.02 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.51 | 1.75 | ↑ ✗ |
| mapping stage p95, ms | 7.30 | 7.72 | ↑ ✗ |
| relocalisation stage p95, ms | 0.22 | 0.21 |  |
| local BA time p50, ms | 7.01 | 5.09 | ↓ ✓ |
| local BA time p95, ms | 37.86 | 18.47 | ↓ ✓ |
| local BA time max, ms | 60.95 | 38.53 | ↓ ✓ |
| throughput, fps | 62 | 56 | ↓ ✗ |
| heap max, MB | 130 | 132 |  |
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
| frame time p95, ms | 5.0 | 5.1 |  |
| frame time max, ms | 8.1 | 7.5 | ↓ ✓ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 1.16 | 1.23 | ↑ ✗ |
| pose (PnP) stage p95, ms | 0.14 | 0.13 |  |
| mapping stage p95, ms | 3.52 | 3.47 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 611 | 587 |  |
| heap max, MB | 103 | 119 | ↑ ✗ |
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
| frame time p50, ms | 14.4 | 14.5 |  |
| frame time p95, ms | 24.9 | 25.9 |  |
| frame time max, ms | 35.7 | 43.4 | ↑ ✗ |
| local BA calls | 11 | 11 |  |
| KLT stage p95, ms | 17.85 | 18.15 |  |
| pose (PnP) stage p95, ms | 1.30 | 1.35 |  |
| mapping stage p95, ms | 6.57 | 7.09 | ↑ ✗ |
| relocalisation stage p95, ms | 0.18 | 0.16 | ↓ ✓ |
| local BA time p50, ms | 6.06 | 6.48 | ↑ ✗ |
| local BA time p95, ms | 14.15 | 12.74 | ↓ ✓ |
| local BA time max, ms | 14.15 | 12.74 | ↓ ✓ |
| throughput, fps | 68 | 65 |  |
| heap max, MB | 136 | 140 |  |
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
| frame time p50, ms | 17.0 | 17.6 |  |
| frame time p95, ms | 29.4 | 29.4 |  |
| frame time max, ms | 48.2 | 41.1 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 19.72 | 19.18 |  |
| pose (PnP) stage p95, ms | 2.07 | 2.10 |  |
| mapping stage p95, ms | 7.33 | 8.46 | ↑ ✗ |
| relocalisation stage p95, ms | 0.25 | 0.23 | ↓ ✓ |
| local BA time p50, ms | 6.03 | 5.44 | ↓ ✓ |
| local BA time p95, ms | 15.07 | 16.34 | ↑ ✗ |
| local BA time max, ms | 15.58 | 16.98 | ↑ ✗ |
| throughput, fps | 53 | 53 |  |
| heap max, MB | 141 | 141 |  |
| landmarks max | 609 | 609 |  |
| map size est., KB | 128 | 128 |  |

## interruption

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 3.6 | 3.6 |  |
| ATE max, cm | 17.6 | 17.5 |  |
| ATE without marker rms, cm | 4.7 | 4.7 |  |
| rotation error mean, ° | 0.36 | 0.36 |  |
| drift: end error w/o marker, cm | 0.2 | 0.2 |  |
| drift: error per metre, % | 0.1 | 0.1 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.4 | 15.4 | ↑ ✗ |
| frame time p95, ms | 25.0 | 26.9 | ↑ ✗ |
| frame time max, ms | 37.6 | 52.1 | ↑ ✗ |
| local BA calls | 9 | 9 |  |
| KLT stage p95, ms | 18.77 | 19.52 |  |
| pose (PnP) stage p95, ms | 1.30 | 1.68 | ↑ ✗ |
| mapping stage p95, ms | 5.97 | 7.23 | ↑ ✗ |
| relocalisation stage p95, ms | 0.24 | 0.24 |  |
| local BA time p50, ms | 4.33 | 4.90 | ↑ ✗ |
| local BA time p95, ms | 11.00 | 11.89 | ↑ ✗ |
| local BA time max, ms | 11.00 | 11.89 | ↑ ✗ |
| throughput, fps | 65 | 60 | ↓ ✗ |
| heap max, MB | 123 | 151 | ↑ ✗ |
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
| frame time p50, ms | 14.8 | 16.2 | ↑ ✗ |
| frame time p95, ms | 27.0 | 28.0 |  |
| frame time max, ms | 44.9 | 56.1 | ↑ ✗ |
| local BA calls | 24 | 24 |  |
| KLT stage p95, ms | 17.84 | 19.85 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.59 | 1.95 | ↑ ✗ |
| mapping stage p95, ms | 7.56 | 7.81 |  |
| relocalisation stage p95, ms | 0.20 | 0.24 | ↑ ✗ |
| local BA time p50, ms | 5.11 | 4.85 |  |
| local BA time p95, ms | 12.16 | 14.58 | ↑ ✗ |
| local BA time max, ms | 12.95 | 15.80 | ↑ ✗ |
| throughput, fps | 63 | 56 | ↓ ✗ |
| heap max, MB | 126 | 156 | ↑ ✗ |
| landmarks max | 600 | 600 |  |
| map size est., KB | 127 | 127 |  |

## room-loop

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 5.1 | 4.7 | ↓ ✓ |
| ATE max, cm | 12.2 | 11.0 | ↓ ✓ |
| ATE without marker rms, cm | 5.8 | 5.3 | ↓ ✓ |
| rotation error mean, ° | 1.22 | 1.02 | ↓ ✓ |
| drift: end error w/o marker, cm | 4.6 | 1.9 | ↓ ✓ |
| drift: error per metre, % | 0.4 | 0.2 | ↓ ✓ |
| tracked w/o marker, s | 27.6 | 27.6 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 18.4 | 15.9 | ↓ ✓ |
| frame time p95, ms | 36.1 | 30.5 | ↓ ✓ |
| frame time max, ms | 61.0 | 48.0 | ↓ ✓ |
| local BA calls | 94 | 94 |  |
| KLT stage p95, ms | 19.31 | 16.93 | ↓ ✓ |
| pose (PnP) stage p95, ms | 2.18 | 1.96 | ↓ ✓ |
| mapping stage p95, ms | 13.02 | 11.40 | ↓ ✓ |
| relocalisation stage p95, ms | 10.38 | 9.69 | ↓ ✓ |
| local BA time p50, ms | 6.74 | 6.01 | ↓ ✓ |
| local BA time p95, ms | 12.76 | 10.47 | ↓ ✓ |
| local BA time max, ms | 23.73 | 25.31 | ↑ ✗ |
| throughput, fps | 48 | 56 | ↑ ✓ |
| heap max, MB | 151 | 175 | ↑ ✗ |
| landmarks max | 1181 | 1186 |  |
| map size est., KB | 249 | 250 |  |

## room-scan

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.3 | 2.3 |  |
| ATE max, cm | 4.2 | 4.2 |  |
| ATE without marker rms, cm | 2.4 | 2.4 |  |
| rotation error mean, ° | 0.33 | 0.33 |  |
| drift: end error w/o marker, cm | 3.3 | 3.3 |  |
| drift: error per metre, % | 0.3 | 0.3 |  |
| tracked w/o marker, s | 53.1 | 53.1 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 16.6 | 14.6 | ↓ ✓ |
| frame time p95, ms | 46.7 | 40.0 | ↓ ✓ |
| frame time max, ms | 91.6 | 63.0 | ↓ ✓ |
| local BA calls | 101 | 101 |  |
| KLT stage p95, ms | 18.97 | 14.10 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.98 | 1.68 | ↓ ✓ |
| mapping stage p95, ms | 10.64 | 8.48 | ↓ ✓ |
| relocalisation stage p95, ms | 28.24 | 24.94 | ↓ ✓ |
| local BA time p50, ms | 8.22 | 6.18 | ↓ ✓ |
| local BA time p95, ms | 15.93 | 12.30 | ↓ ✓ |
| local BA time max, ms | 17.64 | 14.80 | ↓ ✓ |
| throughput, fps | 49 | 57 | ↑ ✓ |
| heap max, MB | 171 | 170 |  |
| landmarks max | 1447 | 1447 |  |
| map size est., KB | 305 | 305 |  |

## large-area

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 6.9 | 6.9 |  |
| ATE max, cm | 13.4 | 13.4 |  |
| ATE without marker rms, cm | 7.4 | 7.4 |  |
| rotation error mean, ° | 0.73 | 0.73 |  |
| drift: end error w/o marker, cm | 10.3 | 10.3 |  |
| drift: error per metre, % | 0.7 | 0.7 |  |
| tracked w/o marker, s | 32.5 | 32.5 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 16.0 | 16.0 |  |
| frame time p95, ms | 31.1 | 30.8 |  |
| frame time max, ms | 60.8 | 61.7 |  |
| local BA calls | 153 | 153 |  |
| KLT stage p95, ms | 16.63 | 15.80 |  |
| pose (PnP) stage p95, ms | 1.81 | 1.67 | ↓ ✓ |
| mapping stage p95, ms | 9.89 | 10.88 | ↑ ✗ |
| relocalisation stage p95, ms | 10.16 | 10.03 |  |
| local BA time p50, ms | 4.63 | 5.14 | ↑ ✗ |
| local BA time p95, ms | 9.50 | 10.40 | ↑ ✗ |
| local BA time max, ms | 12.59 | 17.44 | ↑ ✗ |
| throughput, fps | 55 | 55 |  |
| heap max, MB | 152 | 160 |  |
| landmarks max | 1538 | 1538 |  |
| map size est., KB | 324 | 324 |  |

## street

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 13.6 | 13.6 |  |
| ATE max, cm | 34.2 | 34.2 |  |
| ATE without marker rms, cm | 14.9 | 14.9 |  |
| rotation error mean, ° | 1.12 | 1.12 |  |
| drift: end error w/o marker, cm | 17.0 | 17.0 |  |
| drift: error per metre, % | 0.6 | 0.6 |  |
| tracked w/o marker, s | 38.9 | 38.9 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 16.2 | 17.8 | ↑ ✗ |
| frame time p95, ms | 27.5 | 33.7 | ↑ ✗ |
| frame time max, ms | 59.5 | 74.8 | ↑ ✗ |
| local BA calls | 239 | 239 |  |
| KLT stage p95, ms | 15.24 | 19.31 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.47 | 1.66 | ↑ ✗ |
| mapping stage p95, ms | 11.50 | 13.04 | ↑ ✗ |
| relocalisation stage p95, ms | 5.74 | 5.61 |  |
| local BA time p50, ms | 4.66 | 5.03 | ↑ ✗ |
| local BA time p95, ms | 10.46 | 11.65 | ↑ ✗ |
| local BA time max, ms | 35.33 | 45.49 | ↑ ✗ |
| throughput, fps | 55 | 50 | ↓ ✗ |
| heap max, MB | 162 | 159 |  |
| landmarks max | 2370 | 2370 |  |
| map size est., KB | 500 | 500 |  |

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
| frame time p50, ms | 13.4 | 14.9 | ↑ ✗ |
| frame time p95, ms | 19.8 | 27.0 | ↑ ✗ |
| frame time max, ms | 35.4 | 34.5 |  |
| local BA calls | 11 | 11 |  |
| KLT stage p95, ms | 14.07 | 18.72 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.28 | 1.49 | ↑ ✗ |
| mapping stage p95, ms | 5.67 | 7.12 | ↑ ✗ |
| relocalisation stage p95, ms | 6.34 | 8.40 | ↑ ✗ |
| local BA time p50, ms | 5.64 | 6.82 | ↑ ✗ |
| local BA time p95, ms | 12.44 | 15.14 | ↑ ✗ |
| local BA time max, ms | 12.44 | 15.14 | ↑ ✗ |
| throughput, fps | 86 | 70 | ↓ ✗ |
| heap max, MB | 147 | 157 | ↑ ✗ |
| landmarks max | 516 | 516 |  |
| map size est., KB | 109 | 109 |  |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.5 | 3.1 | ↑ ✗ |
| ATE max, cm | 6.0 | 7.3 | ↑ ✗ |
| ATE without marker rms, cm | 3.2 | 4.0 | ↑ ✗ |
| rotation error mean, ° | 0.27 | 0.30 | ↑ ✗ |
| drift: end error w/o marker, cm | 0.9 | 0.9 |  |
| drift: error per metre, % | 0.8 | 0.8 |  |
| tracked w/o marker, s | 4.5 | 4.5 |  |
| coverage, % | 93 | 93 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 1.20 | 1.20 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 13.0 | 13.4 |  |
| frame time p95, ms | 19.9 | 22.0 | ↑ ✗ |
| frame time max, ms | 40.1 | 32.1 | ↓ ✓ |
| local BA calls | 10 | 10 |  |
| KLT stage p95, ms | 14.20 | 14.84 |  |
| pose (PnP) stage p95, ms | 1.22 | 1.48 | ↑ ✗ |
| mapping stage p95, ms | 5.15 | 5.81 | ↑ ✗ |
| relocalisation stage p95, ms | 3.10 | 3.09 |  |
| local BA time p50, ms | 4.75 | 4.87 |  |
| local BA time p95, ms | 18.06 | 14.32 | ↓ ✓ |
| local BA time max, ms | 18.06 | 14.32 | ↓ ✓ |
| throughput, fps | 90 | 76 | ↓ ✗ |
| heap max, MB | 126 | 146 | ↑ ✗ |
| landmarks max | 522 | 555 | ↑ ✓ |
| map size est., KB | 110 | 117 | ↑ ✗ |

## twin-walls

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 20.2 | 20.2 |  |
| ATE max, cm | 32.2 | 32.2 |  |
| ATE without marker rms, cm | 23.6 | 23.6 |  |
| rotation error mean, ° | 1.80 | 1.80 |  |
| drift: end error w/o marker, cm | 15.0 | 15.0 |  |
| drift: error per metre, % | 2.9 | 2.9 |  |
| tracked w/o marker, s | 21.4 | 21.4 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.6 | 15.9 | ↑ ✗ |
| frame time p95, ms | 25.8 | 29.8 | ↑ ✗ |
| frame time max, ms | 46.5 | 57.2 | ↑ ✗ |
| local BA calls | 43 | 43 |  |
| KLT stage p95, ms | 15.35 | 18.37 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.77 | 2.13 | ↑ ✗ |
| mapping stage p95, ms | 10.34 | 12.03 | ↑ ✗ |
| relocalisation stage p95, ms | 0.28 | 0.29 |  |
| local BA time p50, ms | 9.38 | 9.42 |  |
| local BA time p95, ms | 14.40 | 19.86 | ↑ ✗ |
| local BA time max, ms | 15.94 | 24.93 | ↑ ✗ |
| throughput, fps | 63 | 55 | ↓ ✗ |
| heap max, MB | 128 | 141 | ↑ ✗ |
| landmarks max | 1282 | 1282 |  |
| map size est., KB | 270 | 270 |  |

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
| frame time p50, ms | 0.1 | 0.2 | ↑ ✗ |
| frame time p95, ms | 0.2 | 0.3 | ↑ ✗ |
| frame time max, ms | 0.3 | 1.5 | ↑ ✗ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.00 | 0.00 |  |
| pose (PnP) stage p95, ms | 0.00 | 0.00 |  |
| mapping stage p95, ms | 0.00 | 0.00 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 6339 | 5450 | ↓ ✗ |
| heap max, MB | 113 | 137 | ↑ ✗ |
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
| frame time p50, ms | 14.7 | 15.6 | ↑ ✗ |
| frame time p95, ms | 21.2 | 26.0 | ↑ ✗ |
| frame time max, ms | 33.7 | 53.7 | ↑ ✗ |
| local BA calls | 10 | 10 |  |
| KLT stage p95, ms | 15.31 | 18.32 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.39 | 1.75 | ↑ ✗ |
| mapping stage p95, ms | 5.98 | 7.10 | ↑ ✗ |
| relocalisation stage p95, ms | 0.10 | 0.10 |  |
| local BA time p50, ms | 5.73 | 8.91 | ↑ ✗ |
| local BA time p95, ms | 19.41 | 28.89 | ↑ ✗ |
| local BA time max, ms | 19.41 | 28.89 | ↑ ✗ |
| throughput, fps | 67 | 59 | ↓ ✗ |
| heap max, MB | 128 | 142 | ↑ ✗ |
| landmarks max | 599 | 599 |  |
| map size est., KB | 126 | 126 |  |

