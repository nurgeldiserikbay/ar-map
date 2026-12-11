# camera-marker — маркер через обычную камеру (без WebXR и ARCore)

Для телефонов без ARCore (Redmi Note 13 Pro 4G). Поза маркера относительно камеры в каждом кадре, якоря комнаты из файла room-anchor, замер дальности распознавания. Положение телефона известно только пока маркер в кадре.

Описание: [docs/p0-02-marker-without-webxr.md](../../docs/p0-02-marker-without-webxr.md). Протокол: [docs/p0-04-measurement-bench.md](../../docs/p0-04-measurement-bench.md#дальность-распознавания-маркера).

```
(cd ../marker-core && npm ci)
npm ci
npm run dev        # на ПК: adb reverse tcp:5174 tcp:5174; на телефоне: http://localhost:5174
npm run dev:https  # или https://<IP-ПК>:5174, самоподписанный сертификат
npm test
npm run build && npm run e2e   # сквозной тест в headless Chromium с поддельной камерой (нужен Playwright)
```
