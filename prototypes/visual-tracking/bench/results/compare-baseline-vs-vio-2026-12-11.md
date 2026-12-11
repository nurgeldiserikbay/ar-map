# Сравнение: baseline-vo → after-vio (СИНТЕТИКА)

Значение «до» → «после». Стрелка ↓/↑ — изменение больше 5 %, в лучшую (✓) или худшую (✗) сторону. Время кадра сравнимо, только если оба прогона сделаны на одной машине.

## walk-1m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.8 | 1.7 |  |
| ATE max, cm | 3.3 | 3.3 |  |
| ATE without marker rms, cm | 2.2 | 2.2 |  |
| rotation error mean, ° | 0.23 | 0.24 |  |
| drift: end error w/o marker, cm | 1.4 | 1.6 | ↑ ✗ |
| drift: error per metre, % | 0.7 | 0.7 | ↑ ✗ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.5 | 13.0 | ↑ ✗ |
| frame time p95, ms | 18.8 | 26.1 | ↑ ✗ |
| throughput, fps | 80 | 64 | ↓ ✗ |
| heap max, MB | 118 | 130 | ↑ ✗ |
| landmarks max | 595 | 596 |  |
| map size est., KB | 126 | 126 |  |

## walk-3m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 5.3 | 6.8 | ↑ ✗ |
| ATE max, cm | 19.7 | 27.5 | ↑ ✗ |
| ATE without marker rms, cm | 5.9 | 7.6 | ↑ ✗ |
| rotation error mean, ° | 0.71 | 0.80 | ↑ ✗ |
| drift: end error w/o marker, cm | 19.7 | 27.5 | ↑ ✗ |
| drift: error per metre, % | 2.9 | 4.1 | ↑ ✗ |
| tracked w/o marker, s | 27.9 | 27.9 |  |
| coverage, % | 98 | 98 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.60 | 0.60 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.6 | 12.0 |  |
| frame time p95, ms | 18.8 | 23.9 | ↑ ✗ |
| throughput, fps | 83 | 67 | ↓ ✗ |
| heap max, MB | 128 | 148 | ↑ ✗ |
| landmarks max | 1200 | 1231 |  |
| map size est., KB | 253 | 260 |  |

## pure-rotation

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 0.9 | 1.5 | ↑ ✗ |
| ATE max, cm | 3.7 | 8.2 | ↑ ✗ |
| ATE without marker rms, cm | 1.0 | 2.3 | ↑ ✗ |
| rotation error mean, ° | 0.19 | 0.20 |  |
| drift: end error w/o marker, cm | 0.2 | 2.1 | ↑ ✗ |
| drift: error per metre, % | — | — |  |
| tracked w/o marker, s | 2.0 | 2.4 | ↑ ✓ |
| coverage, % | 57 | 63 | ↑ ✓ |
| losses | 2 | 2 |  |
| recovery time mean, s | 3.33 | 2.88 | ↓ ✓ |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 9.9 | 10.6 | ↑ ✗ |
| frame time p95, ms | 16.3 | 18.7 | ↑ ✗ |
| throughput, fps | 115 | 94 | ↓ ✗ |
| heap max, MB | 132 | 133 |  |
| landmarks max | 175 | 176 |  |
| map size est., KB | 37 | 37 |  |

## floor-only

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 2.2 |  |
| ATE max, cm | 3.9 | 3.9 |  |
| ATE without marker rms, cm | 2.7 | 2.7 |  |
| rotation error mean, ° | 0.54 | 0.54 |  |
| drift: end error w/o marker, cm | 2.6 | 2.7 |  |
| drift: error per metre, % | 1.2 | 1.2 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.9 | 11.7 | ↑ ✗ |
| frame time p95, ms | 16.0 | 20.4 | ↑ ✗ |
| throughput, fps | 89 | 74 | ↓ ✗ |
| heap max, MB | 134 | 114 | ↓ ✓ |
| landmarks max | 620 | 621 |  |
| map size est., KB | 131 | 131 |  |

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
| frame time p95, ms | 3.9 | 4.0 |  |
| throughput, fps | 775 | 700 | ↓ ✗ |
| heap max, MB | 99 | 80 | ↓ ✓ |
| landmarks max | 28 | 28 |  |
| map size est., KB | 6 | 6 |  |

## motion-blur

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.8 | 4.5 | ↓ ✓ |
| ATE max, cm | 13.3 | 9.7 | ↓ ✓ |
| ATE without marker rms, cm | 6.2 | 5.7 | ↓ ✓ |
| rotation error mean, ° | 0.40 | 0.42 | ↑ ✗ |
| drift: end error w/o marker, cm | 2.0 | 3.9 | ↑ ✗ |
| drift: error per metre, % | 1.7 | 3.2 | ↑ ✗ |
| tracked w/o marker, s | 4.8 | 5.2 | ↑ ✓ |
| coverage, % | 95 | 97 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.90 | 0.50 | ↓ ✓ |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.8 | 11.6 | ↑ ✗ |
| frame time p95, ms | 17.1 | 19.9 | ↑ ✗ |
| throughput, fps | 95 | 79 | ↓ ✗ |
| heap max, MB | 123 | 144 | ↑ ✗ |
| landmarks max | 523 | 629 | ↑ ✓ |
| map size est., KB | 110 | 133 | ↑ ✗ |

## dynamic-object

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.8 | 1.7 |  |
| ATE max, cm | 4.1 | 3.8 | ↓ ✓ |
| ATE without marker rms, cm | 2.2 | 2.2 |  |
| rotation error mean, ° | 0.57 | 0.56 |  |
| drift: end error w/o marker, cm | 4.1 | 3.8 | ↓ ✓ |
| drift: error per metre, % | 1.9 | 1.8 | ↓ ✓ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.5 | 11.8 |  |
| frame time p95, ms | 17.5 | 19.6 | ↑ ✗ |
| throughput, fps | 84 | 78 | ↓ ✗ |
| heap max, MB | 122 | 134 | ↑ ✗ |
| landmarks max | 636 | 630 |  |
| map size est., KB | 134 | 133 |  |

## interruption (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.4 | 1.8 | ↓ ✓ |
| ATE max, cm | 25.2 | 3.6 | ↓ ✓ |
| ATE without marker rms, cm | 5.8 | 2.3 | ↓ ✓ |
| rotation error mean, ° | 0.33 | 0.23 | ↓ ✓ |
| drift: end error w/o marker, cm | 25.1 | 1.9 | ↓ ✓ |
| drift: error per metre, % | 11.5 | 0.9 | ↓ ✓ |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.9 | 11.6 | ↑ ✗ |
| frame time p95, ms | 18.2 | 21.7 | ↑ ✗ |
| throughput, fps | 90 | 78 | ↓ ✗ |
| heap max, MB | 137 | 160 | ↑ ✗ |
| landmarks max | 556 | 570 |  |
| map size est., KB | 117 | 120 |  |

## repeated-frames

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.9 | 2.9 |  |
| ATE max, cm | 5.6 | 5.6 |  |
| ATE without marker rms, cm | 3.7 | 3.7 |  |
| rotation error mean, ° | 0.39 | 0.39 |  |
| drift: end error w/o marker, cm | 2.9 | 2.8 |  |
| drift: error per metre, % | 1.3 | 1.3 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.4 | 11.7 |  |
| frame time p95, ms | 19.0 | 20.0 | ↑ ✗ |
| throughput, fps | 85 | 77 | ↓ ✗ |
| heap max, MB | 127 | 134 | ↑ ✗ |
| landmarks max | 605 | 600 |  |
| map size est., KB | 128 | 127 |  |

## room-loop (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 7.9 | 2.7 | ↓ ✓ |
| ATE max, cm | 26.0 | 4.7 | ↓ ✓ |
| ATE without marker rms, cm | 11.5 | 3.1 | ↓ ✓ |
| rotation error mean, ° | 0.54 | 0.72 | ↑ ✗ |
| drift: end error w/o marker, cm | 26.0 | 4.5 | ↓ ✓ |
| drift: error per metre, % | 10.9 | 0.4 | ↓ ✓ |
| tracked w/o marker, s | 7.2 | 27.6 | ↑ ✓ |
| coverage, % | 43 | 100 | ↑ ✓ |
| losses | 2 | 0 | ↓ ✓ |
| recovery time mean, s | 10.20 | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 5.7 | 12.2 | ↑ ✗ |
| frame time p95, ms | 13.6 | 22.2 | ↑ ✗ |
| throughput, fps | 163 | 73 | ↓ ✗ |
| heap max, MB | 151 | 171 | ↑ ✗ |
| landmarks max | 315 | 1175 | ↑ ✓ |
| map size est., KB | 66 | 248 | ↑ ✗ |

## large-area (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 40.2 | 11.8 | ↓ ✓ |
| ATE max, cm | 93.6 | 24.5 | ↓ ✓ |
| ATE without marker rms, cm | 42.9 | 12.7 | ↓ ✓ |
| rotation error mean, ° | 1.92 | 0.71 | ↓ ✓ |
| drift: end error w/o marker, cm | 17.5 | 3.6 | ↓ ✓ |
| drift: error per metre, % | 1.9 | 0.3 | ↓ ✓ |
| tracked w/o marker, s | 21.8 | 32.5 | ↑ ✓ |
| coverage, % | 78 | 100 | ↑ ✓ |
| losses | 1 | 0 | ↓ ✓ |
| recovery time mean, s | 10.70 | — |  |
| gross errors (> 0.5 m) | 161 | 0 | ↓ ✓ |
| frame time p50, ms | 11.4 | 12.5 | ↑ ✗ |
| frame time p95, ms | 17.7 | 24.0 | ↑ ✗ |
| throughput, fps | 93 | 70 | ↓ ✗ |
| heap max, MB | 151 | 183 | ↑ ✗ |
| landmarks max | 1200 | 1623 | ↑ ✓ |
| map size est., KB | 253 | 342 | ↑ ✗ |

## fast-turn

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.4 | 2.2 | ↓ ✓ |
| ATE max, cm | 7.0 | 9.2 | ↑ ✗ |
| ATE without marker rms, cm | 3.1 | 2.8 | ↓ ✓ |
| rotation error mean, ° | 0.24 | 0.26 | ↑ ✗ |
| drift: end error w/o marker, cm | 2.1 | 3.1 | ↑ ✗ |
| drift: error per metre, % | 1.9 | 2.8 | ↑ ✗ |
| tracked w/o marker, s | 4.7 | 5.0 | ↑ ✓ |
| coverage, % | 96 | 100 |  |
| losses | 2 | 1 | ↓ ✓ |
| recovery time mean, s | 0.40 | 0.05 | ↓ ✓ |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.7 | 11.5 | ↑ ✗ |
| frame time p95, ms | 16.6 | 20.7 | ↑ ✗ |
| throughput, fps | 110 | 78 | ↓ ✗ |
| heap max, MB | 123 | 157 | ↑ ✗ |
| landmarks max | 527 | 605 | ↑ ✓ |
| map size est., KB | 111 | 128 | ↑ ✗ |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.4 | 2.2 | ↑ ✗ |
| ATE max, cm | 4.0 | 5.3 | ↑ ✗ |
| ATE without marker rms, cm | 1.7 | 2.7 | ↑ ✗ |
| rotation error mean, ° | 0.27 | 0.27 |  |
| drift: end error w/o marker, cm | 2.5 | 2.9 | ↑ ✗ |
| drift: error per metre, % | 2.2 | 2.4 | ↑ ✗ |
| tracked w/o marker, s | 4.5 | 5.0 | ↑ ✓ |
| coverage, % | 93 | 96 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 1.20 | 0.80 | ↓ ✓ |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.5 | 11.7 | ↑ ✗ |
| frame time p95, ms | 16.0 | 22.0 | ↑ ✗ |
| throughput, fps | 116 | 78 | ↓ ✗ |
| heap max, MB | 132 | 147 | ↑ ✗ |
| landmarks max | 529 | 609 | ↑ ✓ |
| map size est., KB | 112 | 128 | ↑ ✗ |

## twin-walls (до: FAIL) (после: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 34.0 | 34.3 |  |
| ATE max, cm | 56.5 | 59.2 |  |
| ATE without marker rms, cm | 38.3 | 38.1 |  |
| rotation error mean, ° | 4.33 | 4.22 |  |
| drift: end error w/o marker, cm | 56.4 | 59.1 |  |
| drift: error per metre, % | 10.9 | 11.5 |  |
| tracked w/o marker, s | 21.4 | 21.4 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 112 | 130 | ↑ ✗ |
| frame time p50, ms | 12.0 | 12.2 |  |
| frame time p95, ms | 20.7 | 21.9 | ↑ ✗ |
| throughput, fps | 76 | 70 | ↓ ✗ |
| heap max, MB | 124 | 147 | ↑ ✗ |
| landmarks max | 1036 | 1171 | ↑ ✓ |
| map size est., KB | 219 | 247 | ↑ ✗ |

После: 130 poses with error > 0.5 m (fabricated pose); 49 unexpected marker conflicts; ATE max 59 cm > 50 cm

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
| frame time p50, ms | 0.1 | 0.1 | ↑ ✗ |
| frame time p95, ms | 0.2 | 0.2 | ↓ ✓ |
| throughput, fps | 6914 | 6615 |  |
| heap max, MB | 118 | 138 | ↑ ✗ |
| landmarks max | 0 | 0 |  |
| map size est., KB | 0 | 0 |  |

## moved-marker (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 114.9 | 0.9 | ↓ ✓ |
| ATE max, cm | 234.6 | 1.8 | ↓ ✓ |
| ATE without marker rms, cm | 113.8 | 1.1 | ↓ ✓ |
| rotation error mean, ° | 5.91 | 0.13 | ↓ ✓ |
| drift: end error w/o marker, cm | 1.1 | 0.5 | ↓ ✓ |
| drift: error per metre, % | 0.7 | 0.2 | ↓ ✓ |
| tracked w/o marker, s | 9.5 | 11.0 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 90 | 0 | ↓ ✓ |
| frame time p50, ms | 11.5 | 12.0 |  |
| frame time p95, ms | 16.0 | 21.2 | ↑ ✗ |
| throughput, fps | 85 | 75 | ↓ ✗ |
| heap max, MB | 136 | 120 | ↓ ✓ |
| landmarks max | 654 | 603 | ↓ ✗ |
| map size est., KB | 138 | 127 | ↓ ✓ |

