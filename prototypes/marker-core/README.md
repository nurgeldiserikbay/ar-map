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
