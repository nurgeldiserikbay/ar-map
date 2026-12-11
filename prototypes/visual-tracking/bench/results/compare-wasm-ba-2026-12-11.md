# Сравнение: before-wasm-ba → after-wasm-ba (СИНТЕТИКА)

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
| frame time p50, ms | 11.8 | 11.7 |  |
| frame time p95, ms | 32.8 | 20.7 | ↓ ✓ |
| frame time max, ms | 94.0 | 54.6 | ↓ ✓ |
| local BA calls | 26 | 26 |  |
| local BA time p50, ms | 5.16 | 1.07 | ↓ ✓ |
| local BA time p95, ms | 54.46 | 2.24 | ↓ ✓ |
| local BA time max, ms | 56.10 | 2.28 | ↓ ✓ |
| throughput, fps | 69 | 76 | ↑ ✓ |
| heap max, MB | 132 | 128 |  |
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
| frame time p50, ms | 11.8 | 11.7 |  |
| frame time p95, ms | 23.6 | 19.7 | ↓ ✓ |
| frame time max, ms | 97.6 | 95.9 |  |
| local BA calls | 74 | 74 |  |
| local BA time p50, ms | 5.06 | 1.02 | ↓ ✓ |
| local BA time p95, ms | 31.68 | 2.44 | ↓ ✓ |
| local BA time max, ms | 32.61 | 2.67 | ↓ ✓ |
| throughput, fps | 69 | 72 | ↑ ✓ |
| heap max, MB | 131 | 137 |  |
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
| frame time p50, ms | 10.6 | 10.6 |  |
| frame time p95, ms | 18.1 | 17.6 |  |
| frame time max, ms | 37.2 | 32.2 | ↓ ✓ |
| local BA calls | 12 | 12 |  |
| local BA time p50, ms | 0.79 | 0.41 | ↓ ✓ |
| local BA time p95, ms | 2.64 | 0.80 | ↓ ✓ |
| local BA time max, ms | 2.64 | 0.80 | ↓ ✓ |
| throughput, fps | 97 | 98 |  |
| heap max, MB | 158 | 161 |  |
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
| frame time p50, ms | 11.4 | 11.3 |  |
| frame time p95, ms | 20.7 | 18.2 | ↓ ✓ |
| frame time max, ms | 66.9 | 83.1 | ↑ ✗ |
| local BA calls | 26 | 26 |  |
| local BA time p50, ms | 4.88 | 0.95 | ↓ ✓ |
| local BA time p95, ms | 18.16 | 1.30 | ↓ ✓ |
| local BA time max, ms | 25.78 | 2.38 | ↓ ✓ |
| throughput, fps | 77 | 78 |  |
| heap max, MB | 117 | 113 |  |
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
| frame time p50, ms | 0.2 | 0.2 | ↑ ✗ |
| frame time p95, ms | 3.7 | 3.9 |  |
| frame time max, ms | 17.5 | 17.2 |  |
| local BA calls | 0 | 0 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 726 | 715 |  |
| heap max, MB | 87 | 109 | ↑ ✗ |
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
| frame time p50, ms | 11.2 | 11.2 |  |
| frame time p95, ms | 17.1 | 16.4 |  |
| frame time max, ms | 45.8 | 54.3 | ↑ ✗ |
| local BA calls | 27 | 27 |  |
| local BA time p50, ms | 3.24 | 0.72 | ↓ ✓ |
| local BA time p95, ms | 9.27 | 1.24 | ↓ ✓ |
| local BA time max, ms | 9.63 | 1.68 | ↓ ✓ |
| throughput, fps | 85 | 85 |  |
| heap max, MB | 137 | 141 |  |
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
| frame time p50, ms | 11.9 | 11.6 |  |
| frame time p95, ms | 20.0 | 19.2 |  |
| frame time max, ms | 48.1 | 51.8 | ↑ ✗ |
| local BA calls | 26 | 26 |  |
| local BA time p50, ms | 3.66 | 0.82 | ↓ ✓ |
| local BA time p95, ms | 9.75 | 1.19 | ↓ ✓ |
| local BA time max, ms | 13.10 | 1.93 | ↓ ✓ |
| throughput, fps | 76 | 79 |  |
| heap max, MB | 131 | 130 |  |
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
| frame time p50, ms | 11.3 | 11.4 |  |
| frame time p95, ms | 18.4 | 18.0 |  |
| frame time max, ms | 48.6 | 55.3 | ↑ ✗ |
| local BA calls | 23 | 23 |  |
| local BA time p50, ms | 4.05 | 0.82 | ↓ ✓ |
| local BA time p95, ms | 8.51 | 1.31 | ↓ ✓ |
| local BA time max, ms | 10.17 | 1.34 | ↓ ✓ |
| throughput, fps | 82 | 81 |  |
| heap max, MB | 160 | 141 | ↓ ✓ |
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
| frame time p50, ms | 11.2 | 11.3 |  |
| frame time p95, ms | 18.9 | 17.0 | ↓ ✓ |
| frame time max, ms | 52.8 | 61.4 | ↑ ✗ |
| local BA calls | 27 | 27 |  |
| local BA time p50, ms | 3.87 | 0.84 | ↓ ✓ |
| local BA time p95, ms | 8.89 | 2.18 | ↓ ✓ |
| local BA time max, ms | 10.86 | 2.93 | ↓ ✓ |
| throughput, fps | 82 | 82 |  |
| heap max, MB | 131 | 160 | ↑ ✗ |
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
| frame time p50, ms | 12.2 | 12.4 |  |
| frame time p95, ms | 22.2 | 20.7 | ↓ ✓ |
| frame time max, ms | 50.7 | 42.9 | ↓ ✓ |
| local BA calls | 99 | 99 |  |
| local BA time p50, ms | 4.93 | 0.89 | ↓ ✓ |
| local BA time p95, ms | 9.90 | 1.31 | ↓ ✓ |
| local BA time max, ms | 19.25 | 2.84 | ↓ ✓ |
| throughput, fps | 73 | 74 |  |
| heap max, MB | 174 | 161 | ↓ ✓ |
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
| frame time p50, ms | 12.7 | 12.2 |  |
| frame time p95, ms | 22.5 | 19.4 | ↓ ✓ |
| frame time max, ms | 67.9 | 68.6 |  |
| local BA calls | 167 | 167 |  |
| local BA time p50, ms | 3.96 | 0.75 | ↓ ✓ |
| local BA time p95, ms | 8.49 | 2.15 | ↓ ✓ |
| local BA time max, ms | 11.49 | 3.25 | ↓ ✓ |
| throughput, fps | 69 | 75 | ↑ ✓ |
| heap max, MB | 164 | 160 |  |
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
| frame time p50, ms | 11.4 | 11.1 |  |
| frame time p95, ms | 20.1 | 17.3 | ↓ ✓ |
| frame time max, ms | 51.6 | 47.7 | ↓ ✓ |
| local BA calls | 27 | 27 |  |
| local BA time p50, ms | 1.59 | 0.54 | ↓ ✓ |
| local BA time p95, ms | 12.57 | 1.15 | ↓ ✓ |
| local BA time max, ms | 13.31 | 1.86 | ↓ ✓ |
| throughput, fps | 81 | 85 |  |
| heap max, MB | 138 | 129 | ↓ ✓ |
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
| frame time p50, ms | 11.5 | 11.1 |  |
| frame time p95, ms | 21.1 | 17.2 | ↓ ✓ |
| frame time max, ms | 51.4 | 55.4 | ↑ ✗ |
| local BA calls | 20 | 20 |  |
| local BA time p50, ms | 3.51 | 0.58 | ↓ ✓ |
| local BA time p95, ms | 12.80 | 1.05 | ↓ ✓ |
| local BA time max, ms | 13.84 | 1.09 | ↓ ✓ |
| throughput, fps | 82 | 87 | ↑ ✓ |
| heap max, MB | 139 | 144 |  |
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
| frame time p50, ms | 12.0 | 12.1 |  |
| frame time p95, ms | 22.5 | 20.9 | ↓ ✓ |
| frame time max, ms | 86.0 | 68.2 | ↓ ✓ |
| local BA calls | 59 | 59 |  |
| local BA time p50, ms | 6.31 | 1.00 | ↓ ✓ |
| local BA time p95, ms | 12.09 | 2.31 | ↓ ✓ |
| local BA time max, ms | 15.84 | 2.52 | ↓ ✓ |
| throughput, fps | 71 | 73 |  |
| heap max, MB | 144 | 146 |  |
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
| frame time p50, ms | 0.1 | 0.1 |  |
| frame time p95, ms | 0.2 | 0.2 |  |
| frame time max, ms | 0.2 | 0.2 | ↑ ✗ |
| local BA calls | 0 | 0 |  |
| local BA time p50, ms | — | — |  |
| local BA time p95, ms | — | — |  |
| local BA time max, ms | — | — |  |
| throughput, fps | 6844 | 6934 |  |
| heap max, MB | 132 | 139 |  |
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
| frame time p50, ms | 11.8 | 11.9 |  |
| frame time p95, ms | 18.8 | 17.7 | ↓ ✓ |
| frame time max, ms | 60.9 | 70.2 | ↑ ✗ |
| local BA calls | 13 | 13 |  |
| local BA time p50, ms | 5.44 | 1.04 | ↓ ✓ |
| local BA time p95, ms | 16.78 | 1.50 | ↓ ✓ |
| local BA time max, ms | 16.78 | 1.50 | ↓ ✓ |
| throughput, fps | 77 | 77 |  |
| heap max, MB | 125 | 126 |  |
| landmarks max | 605 | 605 |  |
| map size est., KB | 128 | 128 |  |

