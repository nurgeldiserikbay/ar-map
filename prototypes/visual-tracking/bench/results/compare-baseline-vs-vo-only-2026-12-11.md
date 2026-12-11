# Сравнение: baseline-vo → after-vo-only (СИНТЕТИКА)

Значение «до» → «после». Стрелка ↓/↑ — изменение больше 5 %, в лучшую (✓) или худшую (✗) сторону. Время кадра сравнимо, только если оба прогона сделаны на одной машине.

## walk-1m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.8 | 1.8 |  |
| ATE max, cm | 3.3 | 3.3 |  |
| ATE without marker rms, cm | 2.2 | 2.2 |  |
| rotation error mean, ° | 0.23 | 0.23 |  |
| drift: end error w/o marker, cm | 1.4 | 1.4 |  |
| drift: error per metre, % | 0.7 | 0.7 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.5 | 11.9 |  |
| frame time p95, ms | 18.8 | 19.0 |  |
| throughput, fps | 80 | 78 |  |
| heap max, MB | 118 | 129 | ↑ ✗ |
| landmarks max | 595 | 595 |  |
| map size est., KB | 126 | 126 |  |

## walk-3m

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 5.3 | 5.3 |  |
| ATE max, cm | 19.7 | 19.7 |  |
| ATE without marker rms, cm | 5.9 | 5.9 |  |
| rotation error mean, ° | 0.71 | 0.72 |  |
| drift: end error w/o marker, cm | 19.7 | 19.7 |  |
| drift: error per metre, % | 2.9 | 2.9 |  |
| tracked w/o marker, s | 27.9 | 27.9 |  |
| coverage, % | 98 | 98 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.60 | 0.60 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.6 | 11.8 |  |
| frame time p95, ms | 18.8 | 18.9 |  |
| throughput, fps | 83 | 79 |  |
| heap max, MB | 128 | 135 | ↑ ✗ |
| landmarks max | 1200 | 1216 |  |
| map size est., KB | 253 | 257 |  |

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
| frame time p50, ms | 9.9 | 9.6 |  |
| frame time p95, ms | 16.3 | 17.3 | ↑ ✗ |
| throughput, fps | 115 | 115 |  |
| heap max, MB | 132 | 136 |  |
| landmarks max | 175 | 175 |  |
| map size est., KB | 37 | 37 |  |

## floor-only

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.2 | 2.2 |  |
| ATE max, cm | 3.9 | 3.9 |  |
| ATE without marker rms, cm | 2.7 | 2.7 |  |
| rotation error mean, ° | 0.54 | 0.54 |  |
| drift: end error w/o marker, cm | 2.6 | 2.6 |  |
| drift: error per metre, % | 1.2 | 1.2 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.9 | 11.2 |  |
| frame time p95, ms | 16.0 | 16.9 | ↑ ✗ |
| throughput, fps | 89 | 86 |  |
| heap max, MB | 134 | 124 | ↓ ✓ |
| landmarks max | 620 | 616 |  |
| map size est., KB | 131 | 130 |  |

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
| frame time p95, ms | 3.9 | 3.7 | ↓ ✓ |
| throughput, fps | 775 | 784 |  |
| heap max, MB | 99 | 88 | ↓ ✓ |
| landmarks max | 28 | 28 |  |
| map size est., KB | 6 | 6 |  |

## motion-blur

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.8 | 4.8 |  |
| ATE max, cm | 13.3 | 13.3 |  |
| ATE without marker rms, cm | 6.2 | 6.2 |  |
| rotation error mean, ° | 0.40 | 0.40 |  |
| drift: end error w/o marker, cm | 2.0 | 2.0 |  |
| drift: error per metre, % | 1.7 | 1.7 |  |
| tracked w/o marker, s | 4.8 | 4.8 |  |
| coverage, % | 95 | 95 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 0.90 | 0.90 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.8 | 11.1 |  |
| frame time p95, ms | 17.1 | 17.4 |  |
| throughput, fps | 95 | 91 |  |
| heap max, MB | 123 | 119 |  |
| landmarks max | 523 | 523 |  |
| map size est., KB | 110 | 110 |  |

## dynamic-object

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.8 | 1.8 |  |
| ATE max, cm | 4.1 | 4.1 |  |
| ATE without marker rms, cm | 2.2 | 2.2 |  |
| rotation error mean, ° | 0.57 | 0.57 |  |
| drift: end error w/o marker, cm | 4.1 | 4.1 |  |
| drift: error per metre, % | 1.9 | 1.9 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.5 | 11.7 |  |
| frame time p95, ms | 17.5 | 18.8 | ↑ ✗ |
| throughput, fps | 84 | 82 |  |
| heap max, MB | 122 | 136 | ↑ ✗ |
| landmarks max | 636 | 632 |  |
| map size est., KB | 134 | 133 |  |

## interruption (до: FAIL) (после: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 4.4 | 4.5 |  |
| ATE max, cm | 25.2 | 25.2 |  |
| ATE without marker rms, cm | 5.8 | 5.8 |  |
| rotation error mean, ° | 0.33 | 0.35 | ↑ ✗ |
| drift: end error w/o marker, cm | 25.1 | 25.1 |  |
| drift: error per metre, % | 11.5 | 11.5 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.9 | 11.0 |  |
| frame time p95, ms | 18.2 | 17.5 |  |
| throughput, fps | 90 | 89 |  |
| heap max, MB | 137 | 148 | ↑ ✗ |
| landmarks max | 556 | 606 | ↑ ✓ |
| map size est., KB | 117 | 128 | ↑ ✗ |

После: ATE max 25 cm > 25 cm

## repeated-frames

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.9 | 2.9 |  |
| ATE max, cm | 5.6 | 5.6 |  |
| ATE without marker rms, cm | 3.7 | 3.7 |  |
| rotation error mean, ° | 0.39 | 0.39 |  |
| drift: end error w/o marker, cm | 2.9 | 2.9 |  |
| drift: error per metre, % | 1.3 | 1.3 |  |
| tracked w/o marker, s | 11.0 | 11.0 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 11.4 | 11.6 |  |
| frame time p95, ms | 19.0 | 19.3 |  |
| throughput, fps | 85 | 83 |  |
| heap max, MB | 127 | 161 | ↑ ✗ |
| landmarks max | 605 | 604 |  |
| map size est., KB | 128 | 127 |  |

## room-loop (до: FAIL) (после: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 7.9 | 7.9 |  |
| ATE max, cm | 26.0 | 26.0 |  |
| ATE without marker rms, cm | 11.5 | 11.5 |  |
| rotation error mean, ° | 0.54 | 0.54 |  |
| drift: end error w/o marker, cm | 26.0 | 26.0 |  |
| drift: error per metre, % | 10.9 | 10.9 |  |
| tracked w/o marker, s | 7.2 | 7.2 |  |
| coverage, % | 43 | 43 |  |
| losses | 2 | 2 |  |
| recovery time mean, s | 10.20 | 10.20 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 5.7 | 5.8 |  |
| frame time p95, ms | 13.6 | 14.5 | ↑ ✗ |
| throughput, fps | 163 | 160 |  |
| heap max, MB | 151 | 143 | ↓ ✓ |
| landmarks max | 315 | 315 |  |
| map size est., KB | 66 | 66 |  |

После: tracked 7.2 s after the marker left, need ≥ 20 s; no accepted marker re-acquisition

## large-area (до: FAIL) (после: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 40.2 | 40.2 |  |
| ATE max, cm | 93.6 | 93.6 |  |
| ATE without marker rms, cm | 42.9 | 42.9 |  |
| rotation error mean, ° | 1.92 | 1.92 |  |
| drift: end error w/o marker, cm | 17.5 | 17.5 |  |
| drift: error per metre, % | 1.9 | 1.9 |  |
| tracked w/o marker, s | 21.8 | 21.8 |  |
| coverage, % | 78 | 78 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 10.70 | 10.70 |  |
| gross errors (> 0.5 m) | 161 | 161 |  |
| frame time p50, ms | 11.4 | 11.9 |  |
| frame time p95, ms | 17.7 | 22.1 | ↑ ✗ |
| throughput, fps | 93 | 85 | ↓ ✗ |
| heap max, MB | 151 | 172 | ↑ ✗ |
| landmarks max | 1200 | 1565 | ↑ ✓ |
| map size est., KB | 253 | 330 | ↑ ✗ |

После: 161 poses with error > 0.5 m (fabricated pose); 67 unexpected marker conflicts

## fast-turn

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 2.4 | 2.4 |  |
| ATE max, cm | 7.0 | 7.0 |  |
| ATE without marker rms, cm | 3.1 | 3.1 |  |
| rotation error mean, ° | 0.24 | 0.24 |  |
| drift: end error w/o marker, cm | 2.1 | 2.1 |  |
| drift: error per metre, % | 1.9 | 1.9 |  |
| tracked w/o marker, s | 4.7 | 4.7 |  |
| coverage, % | 96 | 96 |  |
| losses | 2 | 2 |  |
| recovery time mean, s | 0.40 | 0.40 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.7 | 10.8 |  |
| frame time p95, ms | 16.6 | 20.0 | ↑ ✗ |
| throughput, fps | 110 | 100 | ↓ ✗ |
| heap max, MB | 123 | 146 | ↑ ✗ |
| landmarks max | 527 | 528 |  |
| map size est., KB | 111 | 111 |  |

## occlusion

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 1.4 | 1.4 |  |
| ATE max, cm | 4.0 | 4.0 |  |
| ATE without marker rms, cm | 1.7 | 1.7 |  |
| rotation error mean, ° | 0.27 | 0.26 |  |
| drift: end error w/o marker, cm | 2.5 | 2.5 |  |
| drift: error per metre, % | 2.2 | 2.2 |  |
| tracked w/o marker, s | 4.5 | 4.5 |  |
| coverage, % | 93 | 93 |  |
| losses | 1 | 1 |  |
| recovery time mean, s | 1.20 | 1.20 |  |
| gross errors (> 0.5 m) | 0 | 0 |  |
| frame time p50, ms | 10.5 | 10.4 |  |
| frame time p95, ms | 16.0 | 18.0 | ↑ ✗ |
| throughput, fps | 116 | 113 |  |
| heap max, MB | 132 | 129 |  |
| landmarks max | 529 | 524 |  |
| map size est., KB | 112 | 111 |  |

## twin-walls (до: FAIL) (после: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 34.0 | 33.1 |  |
| ATE max, cm | 56.5 | 56.5 |  |
| ATE without marker rms, cm | 38.3 | 36.8 |  |
| rotation error mean, ° | 4.33 | 4.01 | ↓ ✓ |
| drift: end error w/o marker, cm | 56.4 | 56.4 |  |
| drift: error per metre, % | 10.9 | 10.9 |  |
| tracked w/o marker, s | 21.4 | 21.4 |  |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 112 | 112 |  |
| frame time p50, ms | 12.0 | 11.9 |  |
| frame time p95, ms | 20.7 | 19.6 | ↓ ✓ |
| throughput, fps | 76 | 78 |  |
| heap max, MB | 124 | 130 | ↑ ✗ |
| landmarks max | 1036 | 1159 | ↑ ✓ |
| map size est., KB | 219 | 244 | ↑ ✗ |

После: 112 poses with error > 0.5 m (fabricated pose); 48 unexpected marker conflicts; ATE max 56 cm > 50 cm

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
| frame time p95, ms | 0.2 | 0.2 | ↓ ✓ |
| throughput, fps | 6914 | 6690 |  |
| heap max, MB | 118 | 109 | ↓ ✓ |
| landmarks max | 0 | 0 |  |
| map size est., KB | 0 | 0 |  |

## moved-marker (до: FAIL)

| метрика | до | после | |
|---|---|---|---|
| ATE rms, cm | 114.9 | 0.9 | ↓ ✓ |
| ATE max, cm | 234.6 | 1.8 | ↓ ✓ |
| ATE without marker rms, cm | 113.8 | 1.1 | ↓ ✓ |
| rotation error mean, ° | 5.91 | 0.13 | ↓ ✓ |
| drift: end error w/o marker, cm | 1.1 | 0.6 | ↓ ✓ |
| drift: error per metre, % | 0.7 | 0.3 | ↓ ✓ |
| tracked w/o marker, s | 9.5 | 11.0 | ↑ ✓ |
| coverage, % | 100 | 100 |  |
| losses | 0 | 0 |  |
| recovery time mean, s | — | — |  |
| gross errors (> 0.5 m) | 90 | 0 | ↓ ✓ |
| frame time p50, ms | 11.5 | 11.6 |  |
| frame time p95, ms | 16.0 | 18.4 | ↑ ✗ |
| throughput, fps | 85 | 83 |  |
| heap max, MB | 136 | 132 |  |
| landmarks max | 654 | 598 | ↓ ✗ |
| map size est., KB | 138 | 126 | ↓ ✓ |

