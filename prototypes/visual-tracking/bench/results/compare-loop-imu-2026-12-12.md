# Markerless loop closure: до → после, imu (СИНТЕТИКА)

| сценарий | ok | ATE rms, см | ATE max, см | без маркера max, см | петли (ложные) | ошибка до → после петли, см | reloc p95, мс |
|---|---|---|---|---|---|---|---|
| walk-1m | ok → ok | 0,7 → 0,7 | 1,8 → 1,8 | 1,1 → 1,1 | 0 (0) → 0 (0) | — | 0.2 → 0.2 |
| walk-3m | ok → ok | 2,2 → 2,1 | 6,8 → 6,8 | 6,8 → 6,8 | 0 (0) → 1 (0) | 2,8→1,3 | 5.2 → 4.8 |
| pure-rotation | ok → ok | 1,3 → 1,3 | 6,1 → 6,1 | 6,1 → 6,1 | 0 (0) → 0 (0) | — | 9.0 → 6.8 |
| floor-only | ok → ok | 0,8 → 0,8 | 1,8 → 1,8 | 1,2 → 1,2 | 0 (0) → 0 (0) | — | 0.2 → 0.2 |
| low-texture | ok → ok | 2,0 → 2,0 | 8,9 → 8,9 | — → — | 0 (0) → 0 (0) | — | 0.0 → 0.0 |
| motion-blur | ok → ok | 2,5 → 2,4 | 6,7 → 6,2 | 6,7 → 6,2 | 0 (0) → 1 (0) | 6,2→0,3 | 1.9 → 2.0 |
| dynamic-object | ok → ok | 1,0 → 1,0 | 2,3 → 2,3 | 2,3 → 2,3 | 0 (0) → 0 (0) | — | 0.1 → 0.3 |
| interruption | ok → ok | 0,7 → 0,7 | 1,8 → 1,8 | 1,2 → 1,2 | 0 (0) → 1 (0) | 0,8→1,1 | 0.1 → 0.2 |
| repeated-frames | ok → ok | 1,1 → 1,1 | 2,6 → 2,6 | 2,6 → 2,6 | 0 (0) → 0 (0) | — | 0.1 → 0.1 |
| room-loop | FAIL → ok | 3,8 → 3,0 | 7,9 → 7,5 | 7,9 → 7,5 | 0 (0) → 1 (0) | 7,4→1,3 | 5.7 → 5.3 |
| large-area | ok → ok | 8,8 → 8,8 | 20,7 → 20,7 | 20,7 → 20,7 | 0 (0) → 0 (0) | — | 4.6 → 5.3 |
| fast-turn | ok → ok | 1,1 → 1,1 | 3,7 → 3,7 | 3,7 → 3,7 | 0 (0) → 1 (0) | 2,0→0,5 | 4.5 → 4.6 |
| occlusion | ok → ok | 2,3 → 2,1 | 6,7 → 6,4 | 6,7 → 6,4 | 0 (0) → 1 (0) | 6,4→1,3 | 1.7 → 1.8 |
| twin-walls | ok → ok | 9,7 → 9,6 | 15,5 → 15,5 | 15,5 → 15,5 | 0 (0) → 1 (0) | 14,8→5,1 | 0.3 → 0.2 |
| wrong-marker | ok → ok | — → — | — → — | — → — | 0 (0) → 0 (0) | — | 0.0 → 0.0 |
| moved-marker | ok → ok | 0,7 → 0,7 | 1,8 → 1,8 | 1,5 → 1,5 | 0 (0) → 0 (0) | — | 0.1 → 0.1 |

# Сравнение: before-imu → after-imu (СИНТЕТИКА)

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
| frame time p50, ms | 14.9 | 13.0 | ↓ ✓ |
| frame time p95, ms | 53.3 | 44.4 | ↓ ✓ |
| frame time max, ms | 141.5 | 150.5 | ↑ ✗ |
| local BA calls | 26 | 26 |  |
| KLT stage p95, ms | 19.23 | 17.99 | ↓ ✓ |
| pose (PnP) stage p95, ms | 5.66 | 2.58 | ↓ ✓ |
| mapping stage p95, ms | 13.01 | 8.74 | ↓ ✓ |
| relocalisation stage p95, ms | 0.20 | 0.18 | ↓ ✓ |
| local BA time p50, ms | 13.99 | 7.75 | ↓ ✓ |
| local BA time p95, ms | 100.61 | 116.19 | ↑ ✗ |
| local BA time max, ms | 111.08 | 134.39 | ↑ ✗ |
| throughput, fps | 49 | 57 | ↑ ✓ |
| heap max, MB | 139 | 129 | ↓ ✓ |
| landmarks max | 591 | 591 |  |
| map size est., KB | 125 | 125 |  |

## walk-3m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 2.1 |  |
| ATE max, cm | 6.8 | 6.8 |  |
| ATE without marker rms, cm | 2.4 | 2.3 |  |
| rotation error mean, ° | 0.36 | 0.33 | ↓ ✓ |
| drift: end error w/o marker, cm | 5.0 | 5.0 |  |
| drift: error per metre, % | 0.7 | 0.7 |  |
| tracked w/o marker, s | 27.9 | 27.9 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 15.0 | 12.8 | ↓ ✓ |
| frame time p95, ms | 36.0 | 28.3 | ↓ ✓ |
| frame time max, ms | 134.3 | 103.7 | ↓ ✓ |
| local BA calls | 74 | 71 |  |
| KLT stage p95, ms | 18.17 | 14.95 | ↓ ✓ |
| pose (PnP) stage p95, ms | 3.61 | 1.29 | ↓ ✓ |
| mapping stage p95, ms | 13.26 | 8.78 | ↓ ✓ |
| relocalisation stage p95, ms | 5.24 | 4.78 | ↓ ✓ |
| local BA time p50, ms | 9.15 | 6.22 | ↓ ✓ |
| local BA time p95, ms | 45.20 | 33.54 | ↓ ✓ |
| local BA time max, ms | 84.10 | 64.83 | ↓ ✓ |
| throughput, fps | 52 | 62 | ↑ ✓ |
| heap max, MB | 168 | 140 | ↓ ✓ |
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
| frame time p50, ms | 11.0 | 10.7 |  |
| frame time p95, ms | 23.8 | 18.0 | ↓ ✓ |
| frame time max, ms | 41.2 | 33.4 | ↓ ✓ |
| local BA calls | 12 | 12 |  |
| KLT stage p95, ms | 14.92 | 10.53 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.06 | 0.46 | ↓ ✓ |
| mapping stage p95, ms | 4.27 | 3.62 | ↓ ✓ |
| relocalisation stage p95, ms | 8.99 | 6.78 | ↓ ✓ |
| local BA time p50, ms | 0.83 | 0.70 | ↓ ✓ |
| local BA time p95, ms | 6.47 | 3.62 | ↓ ✓ |
| local BA time max, ms | 6.47 | 3.62 | ↓ ✓ |
| throughput, fps | 84 | 96 | ↑ ✓ |
| heap max, MB | 133 | 136 |  |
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
| frame time p50, ms | 11.7 | 11.7 |  |
| frame time p95, ms | 20.4 | 20.8 |  |
| frame time max, ms | 77.2 | 84.0 | ↑ ✗ |
| local BA calls | 26 | 26 |  |
| KLT stage p95, ms | 11.65 | 12.77 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.11 | 1.07 |  |
| mapping stage p95, ms | 5.61 | 5.97 | ↑ ✗ |
| relocalisation stage p95, ms | 0.20 | 0.23 | ↑ ✗ |
| local BA time p50, ms | 5.15 | 4.33 | ↓ ✓ |
| local BA time p95, ms | 12.07 | 10.01 | ↓ ✓ |
| local BA time max, ms | 25.84 | 27.43 | ↑ ✗ |
| throughput, fps | 76 | 75 |  |
| heap max, MB | 117 | 107 | ↓ ✓ |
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
| frame time p50, ms | 0.2 | 0.2 | ↓ ✓ |
| frame time p95, ms | 3.8 | 3.8 |  |
| frame time max, ms | 17.3 | 17.9 |  |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.83 | 0.89 | ↑ ✗ |
| pose (PnP) stage p95, ms | 0.12 | 0.11 | ↓ ✓ |
| mapping stage p95, ms | 2.68 | 2.76 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 701 | 714 |  |
| heap max, MB | 100 | 114 | ↑ ✗ |
| landmarks max | 28 | 28 |  |
| map size est., KB | 6 | 6 |  |

## motion-blur

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.5 | 2.4 |  |
| ATE max, cm | 6.7 | 6.2 | ↓ ✓ |
| ATE without marker rms, cm | 3.2 | 3.1 |  |
| rotation error mean, ° | 0.25 | 0.24 |  |
| drift: end error w/o marker, cm | 2.2 | 2.2 |  |
| drift: error per metre, % | 1.9 | 1.9 |  |
| tracked w/o marker, s | 5.2 | 5.2 |  |
| coverage, % | 97 | 97 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.50 | 0.50 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.1 | 11.7 |  |
| frame time p95, ms | 21.9 | 21.4 |  |
| frame time max, ms | 64.2 | 57.4 | ↓ ✓ |
| local BA calls | 27 | 26 |  |
| KLT stage p95, ms | 13.43 | 13.17 |  |
| pose (PnP) stage p95, ms | 1.53 | 1.16 | ↓ ✓ |
| mapping stage p95, ms | 5.41 | 4.61 | ↓ ✓ |
| relocalisation stage p95, ms | 1.86 | 1.97 | ↑ ✗ |
| local BA time p50, ms | 2.88 | 3.56 | ↑ ✗ |
| local BA time p95, ms | 10.75 | 10.59 |  |
| local BA time max, ms | 11.75 | 11.21 |  |
| throughput, fps | 76 | 78 |  |
| heap max, MB | 130 | 135 |  |
| landmarks max | 619 | 618 |  |
| map size est., KB | 131 | 130 |  |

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
| frame time p50, ms | 11.9 | 12.3 |  |
| frame time p95, ms | 21.6 | 23.8 | ↑ ✗ |
| frame time max, ms | 59.2 | 54.0 | ↓ ✓ |
| local BA calls | 26 | 26 |  |
| KLT stage p95, ms | 12.91 | 14.24 | ↑ ✗ |
| pose (PnP) stage p95, ms | 1.71 | 1.53 | ↓ ✓ |
| mapping stage p95, ms | 5.95 | 5.53 | ↓ ✓ |
| relocalisation stage p95, ms | 0.10 | 0.26 | ↑ ✗ |
| local BA time p50, ms | 4.47 | 3.76 | ↓ ✓ |
| local BA time p95, ms | 10.90 | 12.52 | ↑ ✗ |
| local BA time max, ms | 14.04 | 17.34 | ↑ ✗ |
| throughput, fps | 75 | 71 | ↓ ✗ |
| heap max, MB | 134 | 124 | ↓ ✓ |
| landmarks max | 615 | 615 |  |
| map size est., KB | 130 | 130 |  |

## interruption

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.7 | 0.7 |  |
| ATE max, cm | 1.8 | 1.8 |  |
| ATE without marker rms, cm | 0.8 | 0.8 |  |
| rotation error mean, ° | 0.12 | 0.12 |  |
| drift: end error w/o marker, cm | 0.8 | 0.5 | ↓ ✓ |
| drift: error per metre, % | 0.4 | 0.2 | ↓ ✓ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.0 | 12.0 |  |
| frame time p95, ms | 23.2 | 21.9 | ↓ ✓ |
| frame time max, ms | 52.1 | 65.3 | ↑ ✗ |
| local BA calls | 23 | 22 |  |
| KLT stage p95, ms | 13.30 | 12.33 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.54 | 1.62 | ↑ ✗ |
| mapping stage p95, ms | 5.41 | 5.01 | ↓ ✓ |
| relocalisation stage p95, ms | 0.10 | 0.21 | ↑ ✗ |
| local BA time p50, ms | 4.99 | 3.67 | ↓ ✓ |
| local BA time p95, ms | 11.77 | 10.09 | ↓ ✓ |
| local BA time max, ms | 11.82 | 10.84 | ↓ ✓ |
| throughput, fps | 74 | 75 |  |
| heap max, MB | 144 | 139 |  |
| landmarks max | 567 | 566 |  |
| map size est., KB | 120 | 119 |  |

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
| frame time p50, ms | 12.1 | 11.7 |  |
| frame time p95, ms | 23.2 | 21.4 | ↓ ✓ |
| frame time max, ms | 57.6 | 70.1 | ↑ ✗ |
| local BA calls | 27 | 27 |  |
| KLT stage p95, ms | 15.73 | 13.44 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.16 | 1.15 |  |
| mapping stage p95, ms | 5.88 | 6.29 | ↑ ✗ |
| relocalisation stage p95, ms | 0.09 | 0.13 | ↑ ✗ |
| local BA time p50, ms | 4.68 | 4.36 | ↓ ✓ |
| local BA time p95, ms | 10.69 | 10.73 |  |
| local BA time max, ms | 13.01 | 12.06 | ↓ ✓ |
| throughput, fps | 72 | 77 | ↑ ✓ |
| heap max, MB | 147 | 145 |  |
| landmarks max | 599 | 599 |  |
| map size est., KB | 126 | 126 |  |

## room-loop (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 3.8 | 3.0 | ↓ ✓ |
| ATE max, cm | 7.9 | 7.5 | ↓ ✓ |
| ATE without marker rms, cm | 4.3 | 3.4 | ↓ ✓ |
| rotation error mean, ° | 0.83 | 0.72 | ↓ ✓ |
| drift: end error w/o marker, cm | 7.7 | 3.3 | ↓ ✓ |
| drift: error per metre, % | 0.7 | 0.3 | ↓ ✓ |
| tracked w/o marker, s | 27.6 | 27.6 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 13.5 | 12.4 | ↓ ✓ |
| frame time p95, ms | 25.7 | 24.2 | ↓ ✓ |
| frame time max, ms | 51.0 | 46.0 | ↓ ✓ |
| local BA calls | 99 | 96 |  |
| KLT stage p95, ms | 14.16 | 12.71 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.85 | 1.47 | ↓ ✓ |
| mapping stage p95, ms | 10.33 | 10.14 |  |
| relocalisation stage p95, ms | 5.69 | 5.26 | ↓ ✓ |
| local BA time p50, ms | 6.00 | 5.30 | ↓ ✓ |
| local BA time p95, ms | 10.72 | 10.98 |  |
| local BA time max, ms | 26.83 | 14.65 | ↓ ✓ |
| throughput, fps | 66 | 70 | ↑ ✓ |
| heap max, MB | 151 | 153 |  |
| landmarks max | 1172 | 1173 |  |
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
| frame time p50, ms | 14.0 | 12.8 | ↓ ✓ |
| frame time p95, ms | 27.1 | 24.6 | ↓ ✓ |
| frame time max, ms | 74.7 | 81.7 | ↑ ✗ |
| local BA calls | 167 | 167 |  |
| KLT stage p95, ms | 15.40 | 12.48 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.62 | 1.18 | ↓ ✓ |
| mapping stage p95, ms | 10.44 | 9.20 | ↓ ✓ |
| relocalisation stage p95, ms | 4.58 | 5.33 | ↑ ✗ |
| local BA time p50, ms | 4.33 | 4.13 |  |
| local BA time p95, ms | 11.28 | 9.64 | ↓ ✓ |
| local BA time max, ms | 35.55 | 23.92 | ↓ ✓ |
| throughput, fps | 63 | 68 | ↑ ✓ |
| heap max, MB | 158 | 185 | ↑ ✗ |
| landmarks max | 1376 | 1376 |  |
| map size est., KB | 290 | 290 |  |

## fast-turn

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.1 | 1.1 |  |
| ATE max, cm | 3.7 | 3.7 |  |
| ATE without marker rms, cm | 1.4 | 1.3 |  |
| rotation error mean, ° | 0.16 | 0.16 |  |
| drift: end error w/o marker, cm | 2.0 | 2.0 |  |
| drift: error per metre, % | 1.8 | 1.8 |  |
| tracked w/o marker, s | 5.0 | 5.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.05 | 0.05 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.6 | 11.5 | ↓ ✓ |
| frame time p95, ms | 25.7 | 21.7 | ↓ ✓ |
| frame time max, ms | 55.7 | 52.4 | ↓ ✓ |
| local BA calls | 27 | 26 |  |
| KLT stage p95, ms | 14.32 | 11.29 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.73 | 1.13 | ↓ ✓ |
| mapping stage p95, ms | 5.92 | 4.83 | ↓ ✓ |
| relocalisation stage p95, ms | 4.54 | 4.56 |  |
| local BA time p50, ms | 2.63 | 3.01 | ↑ ✗ |
| local BA time p95, ms | 15.01 | 10.22 | ↓ ✓ |
| local BA time max, ms | 22.66 | 11.09 | ↓ ✓ |
| throughput, fps | 70 | 78 | ↑ ✓ |
| heap max, MB | 145 | 155 | ↑ ✗ |
| landmarks max | 599 | 601 |  |
| map size est., KB | 126 | 127 |  |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.3 | 2.1 | ↓ ✓ |
| ATE max, cm | 6.7 | 6.4 |  |
| ATE without marker rms, cm | 3.0 | 2.7 | ↓ ✓ |
| rotation error mean, ° | 0.25 | 0.22 | ↓ ✓ |
| drift: end error w/o marker, cm | 2.6 | 2.6 |  |
| drift: error per metre, % | 2.2 | 2.2 |  |
| tracked w/o marker, s | 5.0 | 5.0 |  |
| coverage, % | 96 | 96 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.80 | 0.80 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.8 | 11.8 |  |
| frame time p95, ms | 23.3 | 20.7 | ↓ ✓ |
| frame time max, ms | 58.8 | 65.2 | ↑ ✗ |
| local BA calls | 20 | 18 | ↓ ✗ |
| KLT stage p95, ms | 14.27 | 11.11 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.76 | 1.00 | ↓ ✓ |
| mapping stage p95, ms | 5.19 | 4.56 | ↓ ✓ |
| relocalisation stage p95, ms | 1.73 | 1.78 |  |
| local BA time p50, ms | 4.41 | 2.72 | ↓ ✓ |
| local BA time p95, ms | 12.73 | 17.98 | ↑ ✗ |
| local BA time max, ms | 14.08 | 17.98 | ↑ ✗ |
| throughput, fps | 77 | 80 |  |
| heap max, MB | 135 | 139 |  |
| landmarks max | 596 | 601 |  |
| map size est., KB | 126 | 127 |  |

## twin-walls

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 9.7 | 9.6 |  |
| ATE max, cm | 15.5 | 15.5 |  |
| ATE without marker rms, cm | 11.4 | 11.3 |  |
| rotation error mean, ° | 0.81 | 0.82 |  |
| drift: end error w/o marker, cm | 14.7 | 5.7 | ↓ ✓ |
| drift: error per metre, % | 2.8 | 1.1 | ↓ ✓ |
| tracked w/o marker, s | 21.4 | 21.4 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.6 | 12.0 | ↓ ✓ |
| frame time p95, ms | 24.4 | 23.5 |  |
| frame time max, ms | 79.5 | 83.4 |  |
| local BA calls | 59 | 58 |  |
| KLT stage p95, ms | 13.57 | 11.53 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.69 | 1.28 | ↓ ✓ |
| mapping stage p95, ms | 8.67 | 8.68 |  |
| relocalisation stage p95, ms | 0.35 | 0.24 | ↓ ✓ |
| local BA time p50, ms | 5.66 | 7.01 | ↑ ✗ |
| local BA time p95, ms | 13.72 | 16.35 | ↑ ✗ |
| local BA time max, ms | 16.37 | 18.32 | ↑ ✗ |
| throughput, fps | 67 | 71 | ↑ ✓ |
| heap max, MB | 146 | 129 | ↓ ✓ |
| landmarks max | 1097 | 1099 |  |
| map size est., KB | 231 | 232 |  |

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
| frame time p50, ms | 0.1 | 0.1 |  |
| frame time p95, ms | 0.2 | 0.2 |  |
| frame time max, ms | 0.3 | 0.4 | ↑ ✗ |
| local BA calls | 0 | 0 |  |
| KLT stage p95, ms | 0.00 | 0.00 |  |
| pose (PnP) stage p95, ms | 0.00 | 0.00 |  |
| mapping stage p95, ms | 0.00 | 0.00 |  |
| relocalisation stage p95, ms | 0.00 | 0.00 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 6741 | 7100 | ↑ ✓ |
| heap max, MB | 128 | 145 | ↑ ✗ |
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
| frame time p50, ms | 11.8 | 11.8 |  |
| frame time p95, ms | 22.1 | 18.6 | ↓ ✓ |
| frame time max, ms | 60.6 | 62.8 |  |
| local BA calls | 13 | 13 |  |
| KLT stage p95, ms | 13.87 | 10.62 | ↓ ✓ |
| pose (PnP) stage p95, ms | 1.70 | 1.19 | ↓ ✓ |
| mapping stage p95, ms | 4.96 | 4.26 | ↓ ✓ |
| relocalisation stage p95, ms | 0.10 | 0.08 | ↓ ✓ |
| local BA time p50, ms | 5.84 | 5.70 |  |
| local BA time p95, ms | 14.93 | 12.52 | ↓ ✓ |
| local BA time max, ms | 14.93 | 12.52 | ↓ ✓ |
| throughput, fps | 74 | 77 |  |
| heap max, MB | 134 | 122 | ↓ ✓ |
| landmarks max | 605 | 605 |  |
| map size est., KB | 128 | 128 |  |

