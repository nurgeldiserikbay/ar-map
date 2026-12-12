# Markerless loop closure: до → после, vo (СИНТЕТИКА)

| сценарий | ok | ATE rms, см | ATE max, см | без маркера max, см | петли (ложные) | ошибка до → после петли, см | reloc p95, мс |
|---|---|---|---|---|---|---|---|
| walk-1m | ok → ok | 0,7 → 0,7 | 1,8 → 1,8 | 1,1 → 1,1 | 0 (0) → 0 (0) | — | 0.2 → 0.2 |
| walk-3m | ok → ok | 2,3 → 2,3 | 4,0 → 4,0 | 3,8 → 3,8 | 0 (0) → 0 (0) | — | 5.0 → 4.7 |
| pure-rotation | ok → ok | 0,9 → 0,9 | 3,7 → 3,7 | 3,0 → 3,0 | 0 (0) → 0 (0) | — | 8.7 → 6.5 |
| floor-only | ok → ok | 0,7 → 0,7 | 1,8 → 1,8 | 1,2 → 1,2 | 0 (0) → 0 (0) | — | 0.2 → 0.2 |
| low-texture | ok → ok | 2,0 → 2,0 | 8,9 → 8,9 | — → — | 0 (0) → 0 (0) | — | 0.0 → 0.0 |
| motion-blur | ok → ok | 4,3 → 4,2 | 12,9 → 11,1 | 12,9 → 11,1 | 0 (0) → 1 (0) | 6,8→0,3 | 0.1 → 0.2 |
| dynamic-object | ok → ok | 0,9 → 0,9 | 1,9 → 1,9 | 1,9 → 1,9 | 0 (0) → 0 (0) | — | 0.0 → 0.2 |
| interruption | ok → ok | 3,6 → 3,6 | 17,6 → 17,6 | 17,6 → 17,6 | 0 (0) → 0 (0) | — | 0.0 → 0.2 |
| repeated-frames | ok → ok | 1,3 → 1,3 | 2,5 → 2,5 | 2,5 → 2,5 | 0 (0) → 0 (0) | — | 0.1 → 0.2 |
| room-loop | FAIL → ok | 6,4 → 5,4 | 12,5 → 12,5 | 12,5 → 12,5 | 0 (0) → 1 (0) | 12,5→3,3 | 0.0 → 5.0 |
| large-area | ok → ok | 6,2 → 6,2 | 10,5 → 10,5 | 10,5 → 10,5 | 0 (0) → 0 (0) | — | 0.1 → 5.2 |
| fast-turn | ok → ok | 2,2 → 2,2 | 7,1 → 7,1 | 7,1 → 7,1 | 0 (0) → 1 (0) | 6,8→0,2 | 0.1 → 5.2 |
| occlusion | ok → ok | 2,7 → 2,7 | 6,6 → 6,6 | 6,6 → 6,6 | 0 (0) → 0 (0) | — | 0.1 → 1.9 |
| twin-walls | ok → ok | 20,3 → 20,3 | 32,2 → 32,2 | 32,2 → 32,2 | 0 (0) → 0 (0) | — | 0.3 → 0.2 |
| wrong-marker | ok → ok | — → — | — → — | — → — | 0 (0) → 0 (0) | — | 0.0 → 0.0 |
| moved-marker | ok → ok | 0,7 → 0,7 | 1,8 → 1,8 | 1,4 → 1,4 | 0 (0) → 0 (0) | — | 0.0 → 0.1 |

# Сравнение: before-vo → after-vo (СИНТЕТИКА)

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
| frame time p50, ms | 13.7 | 13.1 |  |
| frame time p95, ms | 32.5 | 36.8 | ↑ ✗ |
| frame time max, ms | 156.2 | 116.0 | ↓ ✓ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 19.49 | 19.40 |  |
| pose (PnP) stage p95, ms | 4.16 | 2.62 | ↓ ✓ |
| mapping stage p95, ms | 14.91 | 14.32 |  |
| relocalisation stage p95, ms | 0.20 | 0.19 | ↓ ✓ |
| local BA time p50, ms | 19.57 | 32.21 | ↑ ✗ |
| local BA time p95, ms | 123.05 | 98.84 | ↓ ✓ |
| local BA time max, ms | 130.12 | 101.90 | ↓ ✓ |
| throughput, fps | 54 | 57 | ↑ ✓ |
| heap max, MB | 130 | 132 |  |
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
| frame time p50, ms | 14.2 | 12.4 | ↓ ✓ |
| frame time p95, ms | 28.0 | 22.1 | ↓ ✓ |
| frame time max, ms | 84.4 | 46.9 | ↓ ✓ |
| local BA calls | 66 | 66 |  |
| KLT stage p95, ms | 17.61 | 14.15 | ↓ ✓ |
| pose (PnP) stage p95, ms | 4.04 | 1.86 | ↓ ✓ |
| mapping stage p95, ms | 12.40 | 8.03 | ↓ ✓ |
| relocalisation stage p95, ms | 4.97 | 4.70 | ↓ ✓ |
| local BA time p50, ms | 9.77 | 5.57 | ↓ ✓ |
| local BA time p95, ms | 51.96 | 12.37 | ↓ ✓ |
| local BA time max, ms | 59.14 | 30.96 | ↓ ✓ |
| throughput, fps | 62 | 73 | ↑ ✓ |
| heap max, MB | 142 | 135 | ↓ ✓ |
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
| frame time p50, ms | 10.4 | 9.9 | ↓ ✓ |
| frame time p95, ms | 19.7 | 15.6 | ↓ ✓ |
| frame time max, ms | 33.6 | 26.6 | ↓ ✓ |
| local BA calls | 2 | 2 |  |
| KLT stage p95, ms | 13.63 | 11.00 | ↓ ✓ |
| pose (PnP) stage p95, ms | 0.86 | 0.52 | ↓ ✓ |
| mapping stage p95, ms | 3.81 | 3.41 | ↓ ✓ |
| relocalisation stage p95, ms | 8.71 | 6.53 | ↓ ✓ |
| local BA time p50, ms | 1.33 | 1.28 |  |
| local BA time p95, ms | 4.06 | 3.21 | ↓ ✓ |
| local BA time max, ms | 4.06 | 3.21 | ↓ ✓ |
| throughput, fps | 102 | 117 | ↑ ✓ |
| heap max, MB | 159 | 132 | ↓ ✓ |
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
| frame time p50, ms | 11.6 | 11.5 |  |
| frame time p95, ms | 18.2 | 19.1 |  |
| frame time max, ms | 35.8 | 40.2 | ↑ ✗ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 12.16 | 13.01 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.20 | 1.36 | ↑ ✗ |
| mapping stage p95, ms | 5.21 | 5.62 | ↑ ✗ |
| relocalisation stage p95, ms | 0.19 | 0.19 |  |
| local BA time p50, ms | 3.91 | 4.50 | ↑ ✗ |
| local BA time p95, ms | 13.64 | 17.08 | ↑ ✗ |
| local BA time max, ms | 24.27 | 26.92 | ↑ ✗ |
| throughput, fps | 81 | 81 |  |
| heap max, MB | 131 | 117 | ↓ ✓ |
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
| frame time p50, ms | 0.2 | 0.2 |  |
| frame time p95, ms | 3.8 | 3.8 |  |
| frame time max, ms | 6.8 | 4.9 | ↓ ✓ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.85 | 0.87 |  |
| pose (PnP) stage p95, ms | 0.10 | 0.10 |  |
| mapping stage p95, ms | 2.71 | 2.68 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 735 | 769 |  |
| heap max, MB | 43 | 119 | ↑ ✗ |
| landmarks max | 28 | 28 |  |
| map size est., KB | 6 | 6 |  |

## motion-blur

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.3 | 4.2 |  |
| ATE max, cm | 12.9 | 11.1 | ↓ ✓ |
| ATE without marker rms, cm | 5.5 | 5.4 |  |
| rotation error mean, ° | 0.31 | 0.31 |  |
| drift: end error w/o marker, cm | 1.3 | 1.3 |  |
| drift: error per metre, % | 1.1 | 1.1 |  |
| tracked w/o marker, s | 4.8 | 4.8 |  |
| coverage, % | 95 | 95 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.90 | 0.90 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.0 | 11.2 |  |
| frame time p95, ms | 19.0 | 16.8 | ↓ ✓ |
| frame time max, ms | 33.5 | 28.0 | ↓ ✓ |
| local BA calls | 11 | 11 |  |
| KLT stage p95, ms | 12.85 | 12.93 |  |
| pose (PnP) stage p95, ms | 1.23 | 1.31 | ↑ ✗ |
| mapping stage p95, ms | 5.21 | 4.28 | ↓ ✓ |
| relocalisation stage p95, ms | 0.05 | 0.16 | ↑ ✗ |
| local BA time p50, ms | 7.49 | 7.99 | ↑ ✗ |
| local BA time p95, ms | 14.86 | 11.77 | ↓ ✓ |
| local BA time max, ms | 14.86 | 11.77 | ↓ ✓ |
| throughput, fps | 90 | 91 |  |
| heap max, MB | 136 | 143 |  |
| landmarks max | 517 | 517 |  |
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
| frame time p50, ms | 11.9 | 12.0 |  |
| frame time p95, ms | 18.7 | 19.5 |  |
| frame time max, ms | 28.3 | 30.1 | ↑ ✗ |
| local BA calls | 23 | 23 |  |
| KLT stage p95, ms | 12.07 | 13.95 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.30 | 1.39 | ↑ ✗ |
| mapping stage p95, ms | 5.30 | 5.66 | ↑ ✗ |
| relocalisation stage p95, ms | 0.05 | 0.23 | ↑ ✗ |
| local BA time p50, ms | 4.00 | 4.21 | ↑ ✗ |
| local BA time p95, ms | 10.02 | 10.00 |  |
| local BA time max, ms | 11.52 | 16.43 | ↑ ✗ |
| throughput, fps | 80 | 78 |  |
| heap max, MB | 135 | 162 | ↑ ✗ |
| landmarks max | 609 | 609 |  |
| map size est., KB | 128 | 128 |  |

## interruption

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 3.6 | 3.6 |  |
| ATE max, cm | 17.6 | 17.6 |  |
| ATE without marker rms, cm | 4.7 | 4.7 |  |
| rotation error mean, ° | 0.36 | 0.36 |  |
| drift: end error w/o marker, cm | 0.2 | 0.2 |  |
| drift: error per metre, % | 0.1 | 0.1 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.1 | 10.8 |  |
| frame time p95, ms | 17.3 | 16.5 |  |
| frame time max, ms | 25.2 | 20.5 | ↓ ✓ |
| local BA calls | 9 | 9 |  |
| KLT stage p95, ms | 12.45 | 11.27 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.04 | 0.96 | ↓ ✓ |
| mapping stage p95, ms | 3.93 | 3.78 |  |
| relocalisation stage p95, ms | 0.03 | 0.17 | ↑ ✗ |
| local BA time p50, ms | 3.80 | 2.97 | ↓ ✓ |
| local BA time p95, ms | 11.76 | 10.19 | ↓ ✓ |
| local BA time max, ms | 11.76 | 10.19 | ↓ ✓ |
| throughput, fps | 91 | 92 |  |
| heap max, MB | 125 | 139 | ↑ ✗ |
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
| frame time p50, ms | 12.2 | 11.2 | ↓ ✓ |
| frame time p95, ms | 22.2 | 17.3 | ↓ ✓ |
| frame time max, ms | 35.4 | 42.9 | ↑ ✗ |
| local BA calls | 24 | 24 |  |
| KLT stage p95, ms | 16.15 | 11.54 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.58 | 1.20 | ↓ ✓ |
| mapping stage p95, ms | 6.91 | 5.57 | ↓ ✓ |
| relocalisation stage p95, ms | 0.08 | 0.17 | ↑ ✗ |
| local BA time p50, ms | 4.83 | 4.78 |  |
| local BA time p95, ms | 12.30 | 11.91 |  |
| local BA time max, ms | 13.50 | 18.84 | ↑ ✗ |
| throughput, fps | 73 | 85 | ↑ ✓ |
| heap max, MB | 135 | 141 |  |
| landmarks max | 600 | 600 |  |
| map size est., KB | 127 | 127 |  |

## room-loop (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 6.4 | 5.4 | ↓ ✓ |
| ATE max, cm | 12.5 | 12.5 |  |
| ATE without marker rms, cm | 7.3 | 6.2 | ↓ ✓ |
| rotation error mean, ° | 1.41 | 1.27 | ↓ ✓ |
| drift: end error w/o marker, cm | 12.2 | 3.2 | ↓ ✓ |
| drift: error per metre, % | 1.1 | 0.3 | ↓ ✓ |
| tracked w/o marker, s | 27.6 | 27.6 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.7 | 12.5 |  |
| frame time p95, ms | 21.8 | 21.7 |  |
| frame time max, ms | 32.8 | 33.4 |  |
| local BA calls | 96 | 93 |  |
| KLT stage p95, ms | 14.42 | 13.09 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.74 | 1.40 | ↓ ✓ |
| mapping stage p95, ms | 9.75 | 8.78 | ↓ ✓ |
| relocalisation stage p95, ms | 0.00 | 5.01 | ↑ ✗ |
| local BA time p50, ms | 5.71 | 4.84 | ↓ ✓ |
| local BA time p95, ms | 10.17 | 9.76 |  |
| local BA time max, ms | 13.46 | 20.88 | ↑ ✗ |
| throughput, fps | 73 | 73 |  |
| heap max, MB | 157 | 146 | ↓ ✓ |
| landmarks max | 1176 | 1179 |  |
| map size est., KB | 248 | 249 |  |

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
| frame time p50, ms | 13.3 | 12.4 | ↓ ✓ |
| frame time p95, ms | 22.4 | 20.4 | ↓ ✓ |
| frame time max, ms | 40.7 | 61.6 | ↑ ✗ |
| local BA calls | 153 | 153 |  |
| KLT stage p95, ms | 16.21 | 13.44 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.48 | 1.33 | ↓ ✓ |
| mapping stage p95, ms | 8.97 | 8.05 | ↓ ✓ |
| relocalisation stage p95, ms | 0.08 | 5.16 | ↑ ✗ |
| local BA time p50, ms | 3.90 | 3.85 |  |
| local BA time p95, ms | 10.35 | 8.11 | ↓ ✓ |
| local BA time max, ms | 18.95 | 11.12 | ↓ ✓ |
| throughput, fps | 68 | 74 | ↑ ✓ |
| heap max, MB | 158 | 147 | ↓ ✓ |
| landmarks max | 1421 | 1421 |  |
| map size est., KB | 300 | 300 |  |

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
| frame time p50, ms | 11.3 | 10.9 |  |
| frame time p95, ms | 20.8 | 17.2 | ↓ ✓ |
| frame time max, ms | 35.6 | 29.3 | ↓ ✓ |
| local BA calls | 11 | 11 |  |
| KLT stage p95, ms | 14.64 | 10.50 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.22 | 0.93 | ↓ ✓ |
| mapping stage p95, ms | 5.43 | 4.19 | ↓ ✓ |
| relocalisation stage p95, ms | 0.05 | 5.18 | ↑ ✗ |
| local BA time p50, ms | 7.62 | 6.23 | ↓ ✓ |
| local BA time p95, ms | 20.66 | 13.50 | ↓ ✓ |
| local BA time max, ms | 20.66 | 13.50 | ↓ ✓ |
| throughput, fps | 96 | 107 | ↑ ✓ |
| heap max, MB | 137 | 137 |  |
| landmarks max | 517 | 516 |  |
| map size est., KB | 109 | 109 |  |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.7 | 2.7 |  |
| ATE max, cm | 6.6 | 6.6 |  |
| ATE without marker rms, cm | 3.5 | 3.5 |  |
| rotation error mean, ° | 0.28 | 0.28 |  |
| drift: end error w/o marker, cm | 0.9 | 0.9 |  |
| drift: error per metre, % | 0.8 | 0.8 |  |
| tracked w/o marker, s | 4.5 | 4.5 |  |
| coverage, % | 93 | 93 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 1.20 | 1.20 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.3 | 10.3 |  |
| frame time p95, ms | 17.5 | 15.5 | ↓ ✓ |
| frame time max, ms | 24.0 | 28.9 | ↑ ✗ |
| local BA calls | 10 | 10 |  |
| KLT stage p95, ms | 11.28 | 10.13 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.46 | 1.01 | ↓ ✓ |
| mapping stage p95, ms | 4.41 | 4.17 | ↓ ✓ |
| relocalisation stage p95, ms | 0.06 | 1.86 | ↑ ✗ |
| local BA time p50, ms | 3.96 | 4.70 | ↑ ✗ |
| local BA time p95, ms | 12.70 | 10.43 | ↓ ✓ |
| local BA time max, ms | 12.70 | 10.43 | ↓ ✓ |
| throughput, fps | 114 | 115 |  |
| heap max, MB | 138 | 159 | ↑ ✗ |
| landmarks max | 522 | 522 |  |
| map size est., KB | 110 | 110 |  |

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
| frame time p50, ms | 12.4 | 12.0 |  |
| frame time p95, ms | 22.7 | 20.1 | ↓ ✓ |
| frame time max, ms | 49.2 | 35.1 | ↓ ✓ |
| local BA calls | 44 | 44 |  |
| KLT stage p95, ms | 13.58 | 12.02 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.67 | 1.46 | ↓ ✓ |
| mapping stage p95, ms | 8.82 | 8.23 | ↓ ✓ |
| relocalisation stage p95, ms | 0.28 | 0.22 | ↓ ✓ |
| local BA time p50, ms | 6.89 | 6.25 | ↓ ✓ |
| local BA time p95, ms | 15.08 | 13.23 | ↓ ✓ |
| local BA time max, ms | 24.33 | 18.59 | ↓ ✓ |
| throughput, fps | 74 | 78 |  |
| heap max, MB | 138 | 133 |  |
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
| frame time p50, ms | 0.2 | 0.2 |  |
| frame time p95, ms | 0.2 | 0.2 |  |
| frame time max, ms | 0.3 | 0.3 | ↑ ✗ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.00 | 0.00 |  |
| pose (PnP) stage p95, ms | 0.00 | 0.00 |  |
| mapping stage p95, ms | 0.00 | 0.00 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 6481 | 6349 |  |
| heap max, MB | 111 | 131 | ↑ ✗ |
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
| frame time p50, ms | 11.9 | 11.6 |  |
| frame time p95, ms | 18.9 | 16.8 | ↓ ✓ |
| frame time max, ms | 27.6 | 27.4 |  |
| local BA calls | 10 | 10 |  |
| KLT stage p95, ms | 14.43 | 11.38 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.45 | 1.26 | ↓ ✓ |
| mapping stage p95, ms | 4.50 | 4.67 |  |
| relocalisation stage p95, ms | 0.04 | 0.09 | ↑ ✗ |
| local BA time p50, ms | 6.21 | 7.83 | ↑ ✗ |
| local BA time p95, ms | 16.77 | 16.98 |  |
| local BA time max, ms | 16.77 | 16.98 |  |
| throughput, fps | 80 | 83 |  |
| heap max, MB | 133 | 137 |  |
| landmarks max | 599 | 599 |  |
| map size est., KB | 126 | 126 |  |

