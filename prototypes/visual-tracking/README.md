# visual-tracking (P0-07, эксперимент)

Визуальная одометрия для телефонов без ARCore: напечатанный маркер задаёт систему координат и метрический масштаб, дальше телефон отслеживается по точкам обстановки, в том числе когда маркера нет в кадре. Не SLAM. На телефонах не проверялось.

Описание, результаты синтетики, ограничения, IMU и путь к SLAM: [docs/p0-07-visual-tracking.md](../../docs/p0-07-visual-tracking.md).

```
cd ../marker-core && npm ci && cd ../visual-tracking   # js-aruco2 берётся из marker-core
npm ci
npm test                 # юнит-тесты + короткие синтетические последовательности
npm run typecheck
npm run bench            # 11 синтетических сценариев → bench/results/synthetic-<дата>.{md,json}
npm run bench -- --quick walk-1m moved-marker
npm run replay -- rec.vtrec     # запись с телефона через трекер в Node (без эталона)
npm run build && npm run e2e    # headless Chromium с поддельной камерой (нужен Playwright)
npm run mapbench                 # построение карт → bench/results/map-synthetic-<дата>.{md,json}
npm run dev                      # http://localhost:5175
```

Записи `.vtrec` содержат кадры камеры: только с согласия, только локально, в git не добавлять.

Встраивание в игру без своего интерфейса: `src/runtime.ts` (`startVoTracking`), собирается в пакет `sdk/web` (`npm run build:bundle`).

Построение карт из трекинга и выгрузка в map-draft-v1: [docs/map-building.md](../../docs/map-building.md).
