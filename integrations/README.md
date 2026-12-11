# Интеграция игр: virtual-world (веб) и PetFriend (Unity)

Статус: 2026-12-11, P1-05 (владелец Claude по `docs/contracts/work-ownership.md`). Адаптеры для движков, а не общий SDK: контракты SDK v1, ABI и общие обёртки ведёт ChatGPT, здесь они только используются. Ни один адаптер ещё не запускался внутри игр и на телефонах.

## Что здесь есть
| Путь | Что это |
|---|---|
| `vectors/engine-interop-v1.json` | Общие тестовые векторы для TS и C#: ar-map (правая система, +Y вверх) ↔ движок (левая, +Y вверх, +Z вперёд), «место» из petfriend-docs `SPATIAL_PRINT_FORMAT`. Ожидаемые значения выведены вручную из двух документов, а не получены из кода адаптеров. |
| `web/` | `@ar-map/integration-web`, TypeScript без зависимостей от движка: сессия SDK v1 поверх маркеров, перевод поз в Babylon, «место» общее с PetFriend, драйвер корня ёлки для virtual-world. |
| `unity/com.armap.integration/` | UPM-пакет для Unity 6: та же сессия и те же переводы на C# (сборка `ArMap.Integration.Core` без UnityEngine) и тонкий слой `ArMap.Integration.Unity` (`ArMapContentRoot`). |
| `unity/CoreTests/` | NUnit-тесты движко-независимой части через `dotnet test`, без лицензии Unity, как `tests/CoreTests` в petfriend-game. |

## Системы координат
Обе игры работают в левой системе с +Y вверх и +Z вперёд: Babylon.js по умолчанию (`useRightHandedSystem = false`, так в virtual-world) и Unity. Ядро ar-map правое. Перевод один для обеих игр: `S = diag(1,1,-1)`, `t' = S t`, `q' = (-qx, -qy, qz, qw)` (spatial-frames-v1). Поэтому одна и та же поза даёт одинаковые числа в обеих играх.

«Место» (`PlaceFrame` в PetFriend, `RootFix {pos, yaw}` в virtual-world) — начало и поворот вокруг вертикали в координатах сессии движка. Адаптер строит его:
- из комнаты ar-map (`sessionFromRoom` от `relocalize()` в marker-core): оси места = оси комнаты с перевёрнутой Z;
- из одной напечатанной метки по правилу PetFriend `MarkerFrame`: на полу «вперёд» = верх картинки, на стене «вперёд» = от стены в комнату.

Векторы проверяют, что метка на полу в (1, 0, 2) без поворота даёт место (1, 0, 2) с yaw 0, а метка на стене с нормалью (1, 0, 0) даёт yaw 90°, как в тестовых векторах petfriend-docs. Значит, одна напечатанная метка задаёт одно и то же место в обеих играх.

## Сессия (обе платформы)
`MarkerSpatialSession` реализует часть `SpatialSession` из `docs/contracts/sdk-v1.md`:
- **STANDARD**, когда платформа даёт трекинг мира (WebXR, 8th Wall SLAM в virtual-world, AR Foundation в Unity): поза комнаты держится, пока мир отслеживается. Потеря трекинга мира сбрасывает её, следующая метка открывает новую эпоху (`sessionEpoch`, `parent.revision`).
- **LIGHT marker-relative**, без трекинга мира (Redmi Note 13 Pro 4G с простой камерой): поза есть, только пока видна метка. После ухода метки поза держится `freezeMs` (300 мс) с состоянием `limited`, затем `lost`, и поз больше нет. Экстраполяции нет.
- Оценки помечены `calibrated: false`, `covariance6: null`. `consistency: 'consistent'` означает согласие двух и более меток, а не подлинность.
- Очередь ограничена: доставляется последнее состояние и последняя поза. В вебе доставка идёт через microtask, в Unity через `Pump()` в `Update`. После `stop()` обработчики не вызываются, `stop()` можно звать повторно, ожидающий `localize()` отменяется с `CANCELLED`.
- `createAnchor`, `resolveAnchor`, `nearbyAnchors`, `checkScene` возвращают `UNSUPPORTED`: это серверный API (область ChatGPT). Когда он появится, адаптер будет вызывать общий клиент, а не свой.

## virtual-world: как подключить
Игра сохраняет всё своё: GPS, 8th Wall, ORB-поиск по фото, хранение. ar-map добавляет комнату по напечатанным меткам с согласием нескольких меток и общее с PetFriend «место».

```ts
import { MarkerSpatialSession, VirtualWorldRootDriver } from '@ar-map/integration-web';
import { relocalize } from '../ar-map/prototypes/marker-core/src/bindings.ts'; // marker-core пока не опубликован как пакет

const session = new MarkerSpatialSession({ mapId: space.id, mapRevision: space.rev, worldTracking: mode.kind === 'ar' || mode.kind === 'slam' });
const driver = new VirtualWorldRootDriver(session, {
  settle: (fix) => { host.glideRoot(new Vector3(...fix.pos), fix.yaw); host.rootFound('marker'); },
  follow: (fix) => { root.position.set(...fix.pos); root.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), fix.yaw); },
  show: (v) => host.showRoot(v),
});
// каждый кадр с камерой (cameraJobs): детекция меток → наблюдения → relocalize → сессия
session.push({ captureMonotonicMs: frame.time, world: xrTrackingState, fix: relocalize(bindings, observations) });
```
- `settle` вызывается один раз за эпоху и снова, только если комната сдвинулась больше чем на 5 см или 3° (дрожание не двигает ёлку). При `conflict` ничего не двигается.
- В LIGHT корень следует за меткой каждый кадр и прячется при потере.
- Если нужен сам корень сцены, а не `RootHost`, есть `bindContentRoot(session, transformNode)`. Проверено на настоящем Babylon 9.38.1 (`NullEngine`): предмет, заданный в координатах места под корнем, оказывается там, куда его ставит поза комнаты ar-map (допуск 1e-6, матрицы Babylon в float32).

## PetFriend: как подключить
```csharp
using ArMap.Integration;
using ArMap.Integration.Unity;

var session = new MarkerSpatialSession(homeId, mapRevision, worldTracking: true);
contentRoot.Bind(session); // ArMapContentRoot под XR Origin: прячет детей без позы

// ARTrackedImageManager.trackablesChanged, только для TrackingState.Tracking:
var marker = UnityMarkerObservation.GravityMarkerFromUnityImage(UnityConvert.ToV3(img.transform.position), UnityConvert.ToQ4(img.transform.rotation));
session.Push(new FrameSample(Time.realtimeSinceStartupAsDouble * 1000, world, RoomFix.FromSingleMarker(marker, roomFromMarker)));

// место в типах PetFriend.Core.Spatial:
var f = ArMapPlaceFrame.FromMarker(marker, MarkerSurface.Floor);
var place = new PlaceFrame(new Vec3(f.Origin.X, f.Origin.Y, f.Origin.Z), f.Yaw);
```
В Unity согласие нескольких меток пока не портировано: одна метка всегда `unverified`. Отбор 10 стабильных наблюдений остаётся за `MarkerAlignment` в PetFriend.

## Ограничения и открытые вопросы
- **Решение PetFriend.** ADR-043 в petfriend-docs (принят 2026-12-08) говорит: «своя платформа позиционирования не строится», общими между играми могут быть только формат метки и система координат. Подключение ar-map к PetFriend противоречит этому ADR. Нужен новый ADR в petfriend-docs, который его заменит, и решение владельца. До этого адаптер ничего не меняет в petfriend-game.
- **Не запускалось в играх и на телефонах.** Слой Unity (`ArMapContentRoot`, `UnityConvert`) в CI не компилируется, потому что нужна лицензия Unity. Локально он собран против заглушек UnityEngine, это ловит только опечатки.
- Предположение о WebXR в Babylon (поза сессии WebXR и мир Babylon отличаются ровно на S) взято из устройства Babylon WebXR и не проверено на телефоне.
- Сцена Babylon с `useRightHandedSystem = true` требует `handedness: 'rh'` (перевода нет).
- Ковариации нет (`covariance6: null`), пока ядро не отдаёт её для маркерной позы.

## Проверка
```bash
cd integrations/web && npm ci && npm run typecheck && npm test     # 37 тестов: векторы, сессия, Babylon, marker-core → место
cd integrations/unity/CoreTests && dotnet test                     # 18 тестов: те же векторы и правила сессии на C#
```
