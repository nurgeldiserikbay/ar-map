# marker-core

Распознавание напечатанных маркеров ArUco и геометрия без WebXR и DOM: работает с кадрами WebXR и с обычной камерой. Используется прототипами `room-anchor` и `camera-marker`.

Описание и числа: [docs/p0-02-marker-without-webxr.md](../../docs/p0-02-marker-without-webxr.md).

```
npm ci
npm test         # Node, синтетика (маркер рисуется трассировкой лучей и распознаётся js-aruco2)
npm run typecheck
PROBE=1 npx vitest run test/pose.test.ts   # ручной зонд дальности на синтетике
```

Пакеты-потребители берут `js-aruco2` из `node_modules` этого пакета, поэтому `npm ci` здесь нужно сделать первым.

## Соответствие контрактам

- `src/bindings.ts` — консенсус маркеров по [uncertainty-v1 §Marker consensus](../../docs/contracts/uncertainty-v1.md): повторяющиеся id отбрасываются, группа — клика попарно согласных кандидатов, равные несовместимые группы → `conflict: tie`, группа без активной привязки → `conflict: suspect-only`; `consistency: 'consistent'` только при ≥ 2 активных маркерах.
- `src/frames.ts` — эталонные (TS) преобразования [spatial-frames-v1](../../docs/contracts/spatial-frames-v1.md): локальная Y-up ↔ ENU, ↔ Unity (через адаптер), WGS84 → ECEF → ENU. `test/contract-vectors.test.ts` прогоняет `tests/contracts/frame-vectors.json`; вектор без обработчика роняет тест.
