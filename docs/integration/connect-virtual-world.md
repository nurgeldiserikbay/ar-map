# Virtual World: что сделать на стороне игры

Подключение Virtual World к AR Map делается в проекте игры. Здесь — что для этого готово в AR Map и что игре сделать у себя. Общая инструкция для любой игры: [connect-a-game.md](connect-a-game.md). История прошлых этапов: [virtual-world.md](virtual-world.md).

Состояние на 2026-12-16: в игре уже есть режим `armap` (`?armap=1`, `modes/arMap.ts`) на закреплённой сборке `vendor/ar-map-web` от коммита AR Map `61416b7` (2026-12-14), свет (`videoLight` на `LightEstimator`), окклюзия рукой и стенами на SDK. На телефонах режим не проверялся.

## 1. Обновить сборку AR Map

Сборка `61416b7` старая. С тех пор в веб-трекере: поправка точек карты после возврата к метке (меньше рывков при шагах с телефоном в руке), режим для медленных телефонов (15 кадров в секунду, метка ищется не на каждом кадре), уличный режим `outdoor`, ускорение ядра C++ (результат тот же, бит в бит).

1. Скачать [ar-map-sdk-web.tgz](https://github.com/nurgeldiserikbay/ar-map/releases/download/sdk-latest/ar-map-sdk-web.tgz) и `.sha256`, сверить.
2. Распаковать: внутри папка `package/` — это та же сборка, что `sdk/web/dist`, плюс `package.json` с точками входа `@ar-map/sdk-web`, `/world-tracking`, `/light`, `/hand-occlusion`.
3. Обновить `vendor/ar-map-web` скриптом игры `node scripts/update-ar-map.mjs --from <папка сборки>`: папка `package/` из архива — это сборка (`BUILD.json` с коммитом AR Map внутри). Если скрипт ждёт ровно `sdk/web/dist`, указать `package/` или поправить проверку пути.
4. Прогнать тесты игры (`test/arMapPose.test.ts`, `e2e/armap.spec.ts`) и проверить на телефоне.

С `61416b7` публичный API пакета (`AR_MAP_WEB_BUNDLE` = `0.1.0`) не менялся, кроме новой необязательной настройки `startVoTracking({ outdoor })`.

## 2. Что ещё перевести с кода игры на SDK

| В игре сейчас | В SDK | Что сделать |
|---|---|---|
| `geo/alignment.ts` (GPS и компас → сцена) | `alignMapToEnu`, `enuFromMap`, `northInMap` | Перейти на SDK, удалить свою копию |
| Свои коллайдеры/проверки «можно ли поставить» в режиме `armap` | `tracking.roomGeometry()` → `roomColliders`, `floorSpot`, `buildNavGrid`/`findPath` | Брать из SDK (уже есть `ViewMode.realFloor` на `floorSpot`) |
| Подсказка «поводите телефоном» | `tracking.scanCoverage()` → подсказка, куда пройти | По желанию |
| `room/relocEngine.ts`, `prints.ts` (узнать комнату по фото без метки) | `makePlacePrint`, `PrintRelocalizer` (перенесено из игры, черновик) | Пока не трогать: формат отпечатков ещё согласуется. Для режима `armap` возврат ёлки на место даёт сама метка (поза ёлки хранится в системе метки) |
| WebXR и 8th Wall | остаются провайдерами позы | Подавать их состояние в общий `WorldTrackingMonitor` (`xrWorldTracking`, `eighthWallWorldTracking`) |

## 3. Что нужно от владельца

- Прогон на телефонах: A51 (`?armap=1` и обычный WebXR) и Redmi Note 13 Pro (`?armap=1`) с распечатанной меткой № 0, 15 см.
- Решение, когда переводить сохранение ёлки с фото-отпечатков игры на систему метки AR Map (данные игроков: старые ёлки остаются на старом механизме).
