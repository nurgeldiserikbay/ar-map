# Сравнение: before-wasm-vision → after-wasm-vision (СИНТЕТИКА)

Значение «до» → «после». Стрелка ↓/↑ — изменение больше 5 %, в лучшую (✓) или худшую (✗) сторону. Время кадра сравнимо, только если оба прогона сделаны на одной машине.

## walk-1m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.7 | 0.7 |  |
| ATE max, cm | 1.8 | 1.8 |  |
| ATE without marker rms, cm | 0.7 | 0.7 |  |
| rotation error mean, ° | 0.11 | 0.11 |  |
| drift: end error w/o marker, cm | 0.6 | 0.6 |  |
| drift: error per metre, % | 0.3 | 0.3 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.8 | 8.4 | ↓ ✓ |
| frame time p95, ms | 25.8 | 17.1 | ↓ ✓ |
| frame time max, ms | 67.7 | 65.0 |  |
| local BA calls | 26 | 26 |  |
| KLT stage p95, ms | 12.32 | 6.70 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.65 | 0.32 | ↓ ✓ |
| mapping stage p95, ms | 6.78 | 4.27 | ↓ ✓ |
| relocalisation stage p95, ms | 0.19 | 0.19 |  |
| local BA time p50, ms | 1.11 | 1.20 | ↑ ✗ |
| local BA time p95, ms | 2.08 | 3.16 | ↑ ✗ |
| local BA time max, ms | 2.72 | 3.30 | ↑ ✗ |
| throughput, fps | 63 | 101 | ↑ ✓ |
| heap max, MB | 125 | 127 |  |
| landmarks max | 591 | 591 |  |
| map size est., KB | 125 | 125 |  |

## walk-3m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 2.2 |  |
| ATE max, cm | 6.8 | 6.8 |  |
| ATE without marker rms, cm | 2.4 | 2.4 |  |
| rotation error mean, ° | 0.36 | 0.36 |  |
| drift: end error w/o marker, cm | 5.0 | 5.0 |  |
| drift: error per metre, % | 0.7 | 0.7 |  |
| tracked w/o marker, s | 27.9 | 27.9 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.4 | 8.7 | ↓ ✓ |
| frame time p95, ms | 27.3 | 15.1 | ↓ ✓ |
| frame time max, ms | 107.5 | 113.3 | ↑ ✗ |
| local BA calls | 74 | 74 |  |
| KLT stage p95, ms | 14.04 | 6.48 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.41 | 0.25 | ↓ ✓ |
| mapping stage p95, ms | 7.32 | 3.82 | ↓ ✓ |
| relocalisation stage p95, ms | 7.10 | 4.90 | ↓ ✓ |
| local BA time p50, ms | 1.19 | 1.12 | ↓ ✓ |
| local BA time p95, ms | 3.06 | 2.86 | ↓ ✓ |
| local BA time max, ms | 8.93 | 10.02 | ↑ ✗ |
| throughput, fps | 56 | 92 | ↑ ✓ |
| heap max, MB | 140 | 158 | ↑ ✗ |
| landmarks max | 1198 | 1198 |  |
| map size est., KB | 253 | 253 |  |

## pure-rotation

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.3 | 1.3 |  |
| ATE max, cm | 6.1 | 6.1 |  |
| ATE without marker rms, cm | 1.8 | 1.8 |  |
| rotation error mean, ° | 0.19 | 0.19 |  |
| drift: end error w/o marker, cm | 2.3 | 2.3 |  |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 2.4 | 2.4 |  |
| coverage, % | 63 | 63 |  |
| losses | 2 | 2 |  |
| recovery time mean, s | 2.88 | 2.88 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 13.2 | 7.6 | ↓ ✓ |
| frame time p95, ms | 23.0 | 14.7 | ↓ ✓ |
| frame time max, ms | 38.4 | 29.6 | ↓ ✓ |
| local BA calls | 12 | 12 |  |
| KLT stage p95, ms | 11.44 | 6.13 | ↓ ✓ |
| pose (PnP) stage p95, ms | 0.54 | 0.23 | ↓ ✓ |
| mapping stage p95, ms | 5.83 | 2.29 | ↓ ✓ |
| relocalisation stage p95, ms | 9.51 | 7.40 | ↓ ✓ |
| local BA time p50, ms | 0.34 | 0.44 | ↑ ✗ |
| local BA time p95, ms | 0.88 | 0.95 | ↑ ✗ |
| local BA time max, ms | 0.88 | 0.95 | ↑ ✗ |
| throughput, fps | 78 | 129 | ↑ ✓ |
| heap max, MB | 136 | 148 | ↑ ✗ |
| landmarks max | 176 | 176 |  |
| map size est., KB | 37 | 37 |  |

## floor-only

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.8 | 0.8 |  |
| ATE max, cm | 1.8 | 1.8 |  |
| ATE without marker rms, cm | 0.9 | 0.9 |  |
| rotation error mean, ° | 0.15 | 0.15 |  |
| drift: end error w/o marker, cm | 0.9 | 0.9 |  |
| drift: error per metre, % | 0.4 | 0.4 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.8 | 8.1 | ↓ ✓ |
| frame time p95, ms | 22.9 | 14.0 | ↓ ✓ |
| frame time max, ms | 77.0 | 77.8 |  |
| local BA calls | 26 | 26 |  |
| KLT stage p95, ms | 13.37 | 6.49 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.58 | 0.24 | ↓ ✓ |
| mapping stage p95, ms | 6.84 | 3.57 | ↓ ✓ |
| relocalisation stage p95, ms | 0.19 | 0.22 | ↑ ✗ |
| local BA time p50, ms | 1.02 | 0.97 |  |
| local BA time p95, ms | 1.41 | 1.47 |  |
| local BA time max, ms | 1.51 | 2.23 | ↑ ✗ |
| throughput, fps | 63 | 107 | ↑ ✓ |
| heap max, MB | 134 | 135 |  |
| landmarks max | 613 | 613 |  |
| map size est., KB | 129 | 129 |  |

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
| frame time p50, ms | 0.2 | 0.3 | ↑ ✗ |
| frame time p95, ms | 6.0 | 3.3 | ↓ ✓ |
| frame time max, ms | 21.0 | 19.1 | ↓ ✓ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.98 | 0.65 | ↓ ✓ |
| pose (PnP) stage p95, ms | 0.10 | 0.07 | ↓ ✓ |
| mapping stage p95, ms | 4.48 | 2.06 | ↓ ✓ |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 468 | 835 | ↑ ✓ |
| heap max, MB | 106 | 127 | ↑ ✗ |
| landmarks max | 28 | 28 |  |
| map size est., KB | 6 | 6 |  |

## motion-blur

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.5 | 2.5 |  |
| ATE max, cm | 6.7 | 6.7 |  |
| ATE without marker rms, cm | 3.2 | 3.2 |  |
| rotation error mean, ° | 0.25 | 0.25 |  |
| drift: end error w/o marker, cm | 2.2 | 2.2 |  |
| drift: error per metre, % | 1.9 | 1.9 |  |
| tracked w/o marker, s | 5.2 | 5.2 |  |
| coverage, % | 97 | 97 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.50 | 0.50 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.8 | 8.2 | ↓ ✓ |
| frame time p95, ms | 25.7 | 14.9 | ↓ ✓ |
| frame time max, ms | 70.8 | 56.6 | ↓ ✓ |
| local BA calls | 27 | 27 |  |
| KLT stage p95, ms | 15.01 | 6.35 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.33 | 0.25 | ↓ ✓ |
| mapping stage p95, ms | 7.68 | 4.15 | ↓ ✓ |
| relocalisation stage p95, ms | 3.45 | 1.00 | ↓ ✓ |
| local BA time p50, ms | 0.80 | 0.74 | ↓ ✓ |
| local BA time p95, ms | 1.35 | 1.34 |  |
| local BA time max, ms | 1.52 | 1.39 | ↓ ✓ |
| throughput, fps | 64 | 110 | ↑ ✓ |
| heap max, MB | 132 | 130 |  |
| landmarks max | 619 | 619 |  |
| map size est., KB | 131 | 131 |  |

## dynamic-object

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.0 | 1.0 |  |
| ATE max, cm | 2.3 | 2.3 |  |
| ATE without marker rms, cm | 1.2 | 1.2 |  |
| rotation error mean, ° | 0.34 | 0.34 |  |
| drift: end error w/o marker, cm | 2.3 | 2.3 |  |
| drift: error per metre, % | 1.0 | 1.0 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.1 | 8.4 | ↓ ✓ |
| frame time p95, ms | 23.8 | 13.0 | ↓ ✓ |
| frame time max, ms | 63.3 | 56.9 | ↓ ✓ |
| local BA calls | 26 | 26 |  |
| KLT stage p95, ms | 13.45 | 6.53 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.74 | 0.24 | ↓ ✓ |
| mapping stage p95, ms | 7.37 | 3.56 | ↓ ✓ |
| relocalisation stage p95, ms | 0.10 | 0.11 | ↑ ✗ |
| local BA time p50, ms | 0.98 | 0.93 |  |
| local BA time p95, ms | 2.51 | 1.39 | ↓ ✓ |
| local BA time max, ms | 3.41 | 1.53 | ↓ ✓ |
| throughput, fps | 62 | 106 | ↑ ✓ |
| heap max, MB | 124 | 147 | ↑ ✗ |
| landmarks max | 615 | 615 |  |
| map size est., KB | 130 | 130 |  |

## interruption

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
| frame time p50, ms | 15.2 | 8.4 | ↓ ✓ |
| frame time p95, ms | 25.5 | 13.5 | ↓ ✓ |
| frame time max, ms | 55.7 | 51.7 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 14.34 | 6.90 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.79 | 0.27 | ↓ ✓ |
| mapping stage p95, ms | 7.08 | 3.81 | ↓ ✓ |
| relocalisation stage p95, ms | 0.10 | 0.09 |  |
| local BA time p50, ms | 0.92 | 0.88 |  |
| local BA time p95, ms | 1.27 | 2.90 | ↑ ✗ |
| local BA time max, ms | 1.68 | 2.94 | ↑ ✗ |
| throughput, fps | 62 | 107 | ↑ ✓ |
| heap max, MB | 129 | 150 | ↑ ✗ |
| landmarks max | 567 | 567 |  |
| map size est., KB | 120 | 120 |  |

## repeated-frames

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.1 | 1.1 |  |
| ATE max, cm | 2.6 | 2.6 |  |
| ATE without marker rms, cm | 1.4 | 1.4 |  |
| rotation error mean, ° | 0.27 | 0.27 |  |
| drift: end error w/o marker, cm | 1.5 | 1.5 |  |
| drift: error per metre, % | 0.7 | 0.7 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.5 | 7.9 | ↓ ✓ |
| frame time p95, ms | 24.5 | 13.9 | ↓ ✓ |
| frame time max, ms | 72.9 | 61.9 | ↓ ✓ |
| local BA calls | 27 | 27 |  |
| KLT stage p95, ms | 12.70 | 6.38 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.87 | 0.24 | ↓ ✓ |
| mapping stage p95, ms | 6.93 | 3.70 | ↓ ✓ |
| relocalisation stage p95, ms | 0.11 | 0.11 |  |
| local BA time p50, ms | 1.04 | 1.02 |  |
| local BA time p95, ms | 1.35 | 2.33 | ↑ ✗ |
| local BA time max, ms | 1.61 | 7.86 | ↑ ✗ |
| throughput, fps | 65 | 110 | ↑ ✓ |
| heap max, MB | 146 | 138 | ↓ ✓ |
| landmarks max | 599 | 599 |  |
| map size est., KB | 126 | 126 |  |

## room-loop

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 3.8 | 3.8 |  |
| ATE max, cm | 7.9 | 7.9 |  |
| ATE without marker rms, cm | 4.3 | 4.3 |  |
| rotation error mean, ° | 0.83 | 0.83 |  |
| drift: end error w/o marker, cm | 7.7 | 7.7 |  |
| drift: error per metre, % | 0.7 | 0.7 |  |
| tracked w/o marker, s | 27.6 | 27.6 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 16.3 | 9.0 | ↓ ✓ |
| frame time p95, ms | 26.8 | 15.3 | ↓ ✓ |
| frame time max, ms | 41.1 | 32.6 | ↓ ✓ |
| local BA calls | 99 | 99 |  |
| KLT stage p95, ms | 13.22 | 6.73 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.93 | 0.22 | ↓ ✓ |
| mapping stage p95, ms | 7.64 | 4.36 | ↓ ✓ |
| relocalisation stage p95, ms | 8.47 | 5.45 | ↓ ✓ |
| local BA time p50, ms | 0.99 | 1.04 | ↑ ✗ |
| local BA time p95, ms | 1.58 | 1.75 | ↑ ✗ |
| local BA time max, ms | 4.25 | 2.56 | ↓ ✓ |
| throughput, fps | 58 | 100 | ↑ ✓ |
| heap max, MB | 173 | 158 | ↓ ✓ |
| landmarks max | 1172 | 1172 |  |
| map size est., KB | 247 | 247 |  |

## large-area

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 8.8 | 8.8 |  |
| ATE max, cm | 20.7 | 20.7 |  |
| ATE without marker rms, cm | 9.4 | 9.4 |  |
| rotation error mean, ° | 0.75 | 0.75 |  |
| drift: end error w/o marker, cm | 10.1 | 10.1 |  |
| drift: error per metre, % | 0.7 | 0.7 |  |
| tracked w/o marker, s | 32.5 | 32.5 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 16.3 | 8.9 | ↓ ✓ |
| frame time p95, ms | 25.5 | 14.1 | ↓ ✓ |
| frame time max, ms | 68.5 | 70.6 |  |
| local BA calls | 167 | 167 |  |
| KLT stage p95, ms | 13.13 | 6.66 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.47 | 0.20 | ↓ ✓ |
| mapping stage p95, ms | 7.71 | 4.20 | ↓ ✓ |
| relocalisation stage p95, ms | 6.45 | 4.30 | ↓ ✓ |
| local BA time p50, ms | 0.88 | 0.83 | ↓ ✓ |
| local BA time p95, ms | 1.39 | 2.04 | ↑ ✗ |
| local BA time max, ms | 3.29 | 11.31 | ↑ ✗ |
| throughput, fps | 58 | 101 | ↑ ✓ |
| heap max, MB | 172 | 176 |  |
| landmarks max | 1376 | 1376 |  |
| map size est., KB | 290 | 290 |  |

## fast-turn

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.1 | 1.1 |  |
| ATE max, cm | 3.7 | 3.7 |  |
| ATE without marker rms, cm | 1.4 | 1.4 |  |
| rotation error mean, ° | 0.16 | 0.16 |  |
| drift: end error w/o marker, cm | 2.0 | 2.0 |  |
| drift: error per metre, % | 1.8 | 1.8 |  |
| tracked w/o marker, s | 5.0 | 5.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.05 | 0.05 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 13.8 | 8.0 | ↓ ✓ |
| frame time p95, ms | 23.4 | 14.6 | ↓ ✓ |
| frame time max, ms | 58.1 | 58.0 |  |
| local BA calls | 27 | 27 |  |
| KLT stage p95, ms | 11.67 | 6.26 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.29 | 0.25 | ↓ ✓ |
| mapping stage p95, ms | 7.01 | 3.35 | ↓ ✓ |
| relocalisation stage p95, ms | 6.67 | 3.86 | ↓ ✓ |
| local BA time p50, ms | 0.68 | 0.64 | ↓ ✓ |
| local BA time p95, ms | 1.61 | 2.36 | ↑ ✗ |
| local BA time max, ms | 3.39 | 7.46 | ↑ ✗ |
| throughput, fps | 67 | 112 | ↑ ✓ |
| heap max, MB | 140 | 149 | ↑ ✗ |
| landmarks max | 599 | 599 |  |
| map size est., KB | 126 | 126 |  |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.3 | 2.3 |  |
| ATE max, cm | 6.7 | 6.7 |  |
| ATE without marker rms, cm | 3.0 | 3.0 |  |
| rotation error mean, ° | 0.25 | 0.25 |  |
| drift: end error w/o marker, cm | 2.6 | 2.6 |  |
| drift: error per metre, % | 2.2 | 2.2 |  |
| tracked w/o marker, s | 5.0 | 5.0 |  |
| coverage, % | 96 | 96 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.80 | 0.80 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 14.2 | 8.0 | ↓ ✓ |
| frame time p95, ms | 23.3 | 13.6 | ↓ ✓ |
| frame time max, ms | 61.0 | 52.2 | ↓ ✓ |
| local BA calls | 20 | 20 |  |
| KLT stage p95, ms | 11.26 | 6.50 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.58 | 0.24 | ↓ ✓ |
| mapping stage p95, ms | 6.71 | 3.42 | ↓ ✓ |
| relocalisation stage p95, ms | 3.37 | 0.88 | ↓ ✓ |
| local BA time p50, ms | 0.80 | 0.62 | ↓ ✓ |
| local BA time p95, ms | 1.06 | 1.21 | ↑ ✗ |
| local BA time max, ms | 1.27 | 6.01 | ↑ ✗ |
| throughput, fps | 69 | 116 | ↑ ✓ |
| heap max, MB | 133 | 151 | ↑ ✗ |
| landmarks max | 596 | 596 |  |
| map size est., KB | 126 | 126 |  |

## twin-walls

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 9.7 | 9.7 |  |
| ATE max, cm | 15.5 | 15.5 |  |
| ATE without marker rms, cm | 11.4 | 11.4 |  |
| rotation error mean, ° | 0.81 | 0.81 |  |
| drift: end error w/o marker, cm | 14.7 | 14.7 |  |
| drift: error per metre, % | 2.8 | 2.8 |  |
| tracked w/o marker, s | 21.4 | 21.4 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.3 | 8.6 | ↓ ✓ |
| frame time p95, ms | 23.6 | 14.3 | ↓ ✓ |
| frame time max, ms | 81.1 | 64.0 | ↓ ✓ |
| local BA calls | 59 | 59 |  |
| KLT stage p95, ms | 11.80 | 6.37 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.50 | 0.22 | ↓ ✓ |
| mapping stage p95, ms | 7.32 | 4.22 | ↓ ✓ |
| relocalisation stage p95, ms | 0.26 | 0.24 | ↓ ✓ |
| local BA time p50, ms | 1.15 | 1.10 |  |
| local BA time p95, ms | 2.55 | 2.27 | ↓ ✓ |
| local BA time max, ms | 3.07 | 13.86 | ↑ ✗ |
| throughput, fps | 61 | 100 | ↑ ✓ |
| heap max, MB | 155 | 135 | ↓ ✓ |
| landmarks max | 1097 | 1097 |  |
| map size est., KB | 231 | 231 |  |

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
| frame time p95, ms | 0.2 | 0.3 | ↑ ✗ |
| frame time max, ms | 0.3 | 2.0 | ↑ ✗ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.00 | 0.00 |  |
| pose (PnP) stage p95, ms | 0.00 | 0.00 |  |
| mapping stage p95, ms | 0.00 | 0.00 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 6259 | 4315 | ↓ ✗ |
| heap max, MB | 140 | 130 | ↓ ✓ |
| landmarks max | 0 | 0 |  |
| map size est., KB | 0 | 0 |  |

## moved-marker

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.7 | 0.7 |  |
| ATE max, cm | 1.8 | 1.8 |  |
| ATE without marker rms, cm | 0.7 | 0.7 |  |
| rotation error mean, ° | 0.12 | 0.12 |  |
| drift: end error w/o marker, cm | 0.6 | 0.6 |  |
| drift: error per metre, % | 0.3 | 0.3 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.2 | 8.6 | ↓ ✓ |
| frame time p95, ms | 21.9 | 12.7 | ↓ ✓ |
| frame time max, ms | 68.0 | 61.4 | ↓ ✓ |
| local BA calls | 13 | 13 |  |
| KLT stage p95, ms | 12.62 | 6.27 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.64 | 0.26 | ↓ ✓ |
| mapping stage p95, ms | 7.04 | 3.88 | ↓ ✓ |
| relocalisation stage p95, ms | 0.10 | 0.09 | ↓ ✓ |
| local BA time p50, ms | 1.16 | 1.06 | ↓ ✓ |
| local BA time p95, ms | 1.74 | 13.68 | ↑ ✗ |
| local BA time max, ms | 1.74 | 13.68 | ↑ ✗ |
| throughput, fps | 63 | 105 | ↑ ✓ |
| heap max, MB | 130 | 137 | ↑ ✗ |
| landmarks max | 605 | 605 |  |
| map size est., KB | 128 | 128 |  |

