# Сравнение: after-vio → after-ba (СИНТЕТИКА)

Значение «до» → «после». Стрелка ↓/↑ — изменение больше 5 %, в лучшую (✓) или худшую (✗) сторону. Время кадра сравнимо, только если оба прогона сделаны на одной машине.

## walk-1m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.7 | 0.7 | ↓ ✓ |
| ATE max, cm | 3.3 | 1.8 | ↓ ✓ |
| ATE without marker rms, cm | 2.2 | 0.7 | ↓ ✓ |
| rotation error mean, ° | 0.24 | 0.11 | ↓ ✓ |
| drift: end error w/o marker, cm | 1.6 | 0.6 | ↓ ✓ |
| drift: error per metre, % | 0.7 | 0.3 | ↓ ✓ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 13.0 | 13.3 |  |
| frame time p95, ms | 26.1 | 53.5 | ↑ ✗ |
| throughput, fps | 64 | 54 | ↓ ✗ |
| heap max, MB | 130 | 137 | ↑ ✗ |
| landmarks max | 596 | 591 |  |
| map size est., KB | 126 | 125 |  |

## walk-3m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 6.8 | 2.2 | ↓ ✓ |
| ATE max, cm | 27.5 | 6.8 | ↓ ✓ |
| ATE without marker rms, cm | 7.6 | 2.4 | ↓ ✓ |
| rotation error mean, ° | 0.80 | 0.36 | ↓ ✓ |
| drift: end error w/o marker, cm | 27.5 | 5.0 | ↓ ✓ |
| drift: error per metre, % | 4.1 | 0.7 | ↓ ✓ |
| tracked w/o marker, s | 27.9 | 27.9 |  |
| coverage, % | 98 | 100 |  |
| losses | 1 | 0 | ↓ ✓ |
| recovery time mean, s | 0.60 | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.0 | 12.8 | ↑ ✗ |
| frame time p95, ms | 23.9 | 31.8 | ↑ ✗ |
| throughput, fps | 67 | 61 | ↓ ✗ |
| heap max, MB | 148 | 143 |  |
| landmarks max | 1231 | 1198 |  |
| map size est., KB | 260 | 253 |  |

## pure-rotation

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.5 | 1.3 | ↓ ✓ |
| ATE max, cm | 8.2 | 6.1 | ↓ ✓ |
| ATE without marker rms, cm | 2.3 | 1.8 | ↓ ✓ |
| rotation error mean, ° | 0.20 | 0.19 |  |
| drift: end error w/o marker, cm | 2.1 | 2.3 | ↑ ✗ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 2.4 | 2.4 |  |
| coverage, % | 63 | 63 |  |
| losses | 2 | 2 |  |
| recovery time mean, s | 2.88 | 2.88 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.6 | 10.7 |  |
| frame time p95, ms | 18.7 | 19.3 |  |
| throughput, fps | 94 | 93 |  |
| heap max, MB | 133 | 141 | ↑ ✗ |
| landmarks max | 176 | 176 |  |
| map size est., KB | 37 | 37 |  |

## floor-only

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 0.8 | ↓ ✓ |
| ATE max, cm | 3.9 | 1.8 | ↓ ✓ |
| ATE without marker rms, cm | 2.7 | 0.9 | ↓ ✓ |
| rotation error mean, ° | 0.54 | 0.15 | ↓ ✓ |
| drift: end error w/o marker, cm | 2.7 | 0.9 | ↓ ✓ |
| drift: error per metre, % | 1.2 | 0.4 | ↓ ✓ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.7 | 11.4 |  |
| frame time p95, ms | 20.4 | 20.8 |  |
| throughput, fps | 74 | 77 |  |
| heap max, MB | 114 | 111 |  |
| landmarks max | 621 | 613 |  |
| map size est., KB | 131 | 129 |  |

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
| frame time p95, ms | 4.0 | 3.9 |  |
| throughput, fps | 700 | 684 |  |
| heap max, MB | 80 | 120 | ↑ ✗ |
| landmarks max | 28 | 28 |  |
| map size est., KB | 6 | 6 |  |

## motion-blur

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.5 | 2.5 | ↓ ✓ |
| ATE max, cm | 9.7 | 6.7 | ↓ ✓ |
| ATE without marker rms, cm | 5.7 | 3.2 | ↓ ✓ |
| rotation error mean, ° | 0.42 | 0.25 | ↓ ✓ |
| drift: end error w/o marker, cm | 3.9 | 2.2 | ↓ ✓ |
| drift: error per metre, % | 3.2 | 1.9 | ↓ ✓ |
| tracked w/o marker, s | 5.2 | 5.2 |  |
| coverage, % | 97 | 97 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.50 | 0.50 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.6 | 11.6 |  |
| frame time p95, ms | 19.9 | 22.5 | ↑ ✗ |
| throughput, fps | 79 | 78 |  |
| heap max, MB | 144 | 134 | ↓ ✓ |
| landmarks max | 629 | 619 |  |
| map size est., KB | 133 | 131 |  |

## dynamic-object

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.7 | 1.0 | ↓ ✓ |
| ATE max, cm | 3.8 | 2.3 | ↓ ✓ |
| ATE without marker rms, cm | 2.2 | 1.2 | ↓ ✓ |
| rotation error mean, ° | 0.56 | 0.34 | ↓ ✓ |
| drift: end error w/o marker, cm | 3.8 | 2.3 | ↓ ✓ |
| drift: error per metre, % | 1.8 | 1.0 | ↓ ✓ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.8 | 12.1 |  |
| frame time p95, ms | 19.6 | 24.1 | ↑ ✗ |
| throughput, fps | 78 | 72 | ↓ ✗ |
| heap max, MB | 134 | 125 | ↓ ✓ |
| landmarks max | 630 | 615 |  |
| map size est., KB | 133 | 130 |  |

## interruption

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.8 | 0.7 | ↓ ✓ |
| ATE max, cm | 3.6 | 1.8 | ↓ ✓ |
| ATE without marker rms, cm | 2.3 | 0.8 | ↓ ✓ |
| rotation error mean, ° | 0.23 | 0.12 | ↓ ✓ |
| drift: end error w/o marker, cm | 1.9 | 0.8 | ↓ ✓ |
| drift: error per metre, % | 0.9 | 0.4 | ↓ ✓ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.6 | 12.0 |  |
| frame time p95, ms | 21.7 | 22.1 |  |
| throughput, fps | 78 | 74 | ↓ ✗ |
| heap max, MB | 160 | 139 | ↓ ✓ |
| landmarks max | 570 | 567 |  |
| map size est., KB | 120 | 120 |  |

## repeated-frames

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.9 | 1.1 | ↓ ✓ |
| ATE max, cm | 5.6 | 2.6 | ↓ ✓ |
| ATE without marker rms, cm | 3.7 | 1.4 | ↓ ✓ |
| rotation error mean, ° | 0.39 | 0.27 | ↓ ✓ |
| drift: end error w/o marker, cm | 2.8 | 1.5 | ↓ ✓ |
| drift: error per metre, % | 1.3 | 0.7 | ↓ ✓ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.7 | 11.3 |  |
| frame time p95, ms | 20.0 | 21.0 |  |
| throughput, fps | 77 | 78 |  |
| heap max, MB | 134 | 141 |  |
| landmarks max | 600 | 599 |  |
| map size est., KB | 127 | 126 |  |

## room-loop

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.7 | 3.8 | ↑ ✗ |
| ATE max, cm | 4.7 | 7.9 | ↑ ✗ |
| ATE without marker rms, cm | 3.1 | 4.3 | ↑ ✗ |
| rotation error mean, ° | 0.72 | 0.83 | ↑ ✗ |
| drift: end error w/o marker, cm | 4.5 | 7.7 | ↑ ✗ |
| drift: error per metre, % | 0.4 | 0.7 | ↑ ✗ |
| tracked w/o marker, s | 27.6 | 27.6 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.2 | 12.8 | ↑ ✗ |
| frame time p95, ms | 22.2 | 24.6 | ↑ ✗ |
| throughput, fps | 73 | 68 | ↓ ✗ |
| heap max, MB | 171 | 160 | ↓ ✓ |
| landmarks max | 1175 | 1172 |  |
| map size est., KB | 248 | 247 |  |

## large-area

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 11.8 | 8.8 | ↓ ✓ |
| ATE max, cm | 24.5 | 20.7 | ↓ ✓ |
| ATE without marker rms, cm | 12.7 | 9.4 | ↓ ✓ |
| rotation error mean, ° | 0.71 | 0.75 | ↑ ✗ |
| drift: end error w/o marker, cm | 3.6 | 10.1 | ↑ ✗ |
| drift: error per metre, % | 0.3 | 0.7 | ↑ ✗ |
| tracked w/o marker, s | 32.5 | 32.5 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.5 | 12.6 |  |
| frame time p95, ms | 24.0 | 23.8 |  |
| throughput, fps | 70 | 69 |  |
| heap max, MB | 183 | 153 | ↓ ✓ |
| landmarks max | 1623 | 1376 | ↓ ✗ |
| map size est., KB | 342 | 290 | ↓ ✓ |

## fast-turn

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 1.1 | ↓ ✓ |
| ATE max, cm | 9.2 | 3.7 | ↓ ✓ |
| ATE without marker rms, cm | 2.8 | 1.4 | ↓ ✓ |
| rotation error mean, ° | 0.26 | 0.16 | ↓ ✓ |
| drift: end error w/o marker, cm | 3.1 | 2.0 | ↓ ✓ |
| drift: error per metre, % | 2.8 | 1.8 | ↓ ✓ |
| tracked w/o marker, s | 5.0 | 5.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.05 | 0.05 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.5 | 11.2 |  |
| frame time p95, ms | 20.7 | 21.0 |  |
| throughput, fps | 78 | 80 |  |
| heap max, MB | 157 | 139 | ↓ ✓ |
| landmarks max | 605 | 599 |  |
| map size est., KB | 128 | 126 |  |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 2.3 | ↑ ✗ |
| ATE max, cm | 5.3 | 6.7 | ↑ ✗ |
| ATE without marker rms, cm | 2.7 | 3.0 | ↑ ✗ |
| rotation error mean, ° | 0.27 | 0.25 | ↓ ✓ |
| drift: end error w/o marker, cm | 2.9 | 2.6 | ↓ ✓ |
| drift: error per metre, % | 2.4 | 2.2 | ↓ ✓ |
| tracked w/o marker, s | 5.0 | 5.0 |  |
| coverage, % | 96 | 96 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.80 | 0.80 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.7 | 11.1 | ↓ ✓ |
| frame time p95, ms | 22.0 | 21.1 |  |
| throughput, fps | 78 | 82 |  |
| heap max, MB | 147 | 128 | ↓ ✓ |
| landmarks max | 609 | 596 |  |
| map size est., KB | 128 | 126 |  |

## twin-walls (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 34.3 | 9.7 | ↓ ✓ |
| ATE max, cm | 59.2 | 15.5 | ↓ ✓ |
| ATE without marker rms, cm | 38.1 | 11.4 | ↓ ✓ |
| rotation error mean, ° | 4.22 | 0.81 | ↓ ✓ |
| drift: end error w/o marker, cm | 59.1 | 14.7 | ↓ ✓ |
| drift: error per metre, % | 11.5 | 2.8 | ↓ ✓ |
| tracked w/o marker, s | 21.4 | 21.4 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 130 | 0 | ↓ ✓ |
| frame time p50, ms | 12.2 | 11.7 |  |
| frame time p95, ms | 21.9 | 24.5 | ↑ ✗ |
| throughput, fps | 70 | 71 |  |
| heap max, MB | 147 | 144 |  |
| landmarks max | 1171 | 1097 | ↓ ✗ |
| map size est., KB | 247 | 231 | ↓ ✓ |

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
| throughput, fps | 6615 | 6779 |  |
| heap max, MB | 138 | 145 | ↑ ✗ |
| landmarks max | 0 | 0 |  |
| map size est., KB | 0 | 0 |  |

## moved-marker

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.9 | 0.7 | ↓ ✓ |
| ATE max, cm | 1.8 | 1.8 |  |
| ATE without marker rms, cm | 1.1 | 0.7 | ↓ ✓ |
| rotation error mean, ° | 0.13 | 0.12 | ↓ ✓ |
| drift: end error w/o marker, cm | 0.5 | 0.6 | ↑ ✗ |
| drift: error per metre, % | 0.2 | 0.3 | ↑ ✗ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 12.0 | 12.0 |  |
| frame time p95, ms | 21.2 | 19.6 | ↓ ✓ |
| throughput, fps | 75 | 74 |  |
| heap max, MB | 120 | 122 |  |
| landmarks max | 603 | 605 |  |
| map size est., KB | 127 | 128 |  |

