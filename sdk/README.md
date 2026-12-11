# SDK ar-map: платформенные обёртки (web и Unity)

Статус: 2026-12-11. Одна обёртка на платформу, без кода под конкретные игры. Обе реализуют один контракт `docs/contracts/sdk-v1.md` (его ведёт ChatGPT) и переводят оси по `docs/contracts/spatial-frames-v1.md`. Игры подстраиваются под этот API сами. Если игре чего-то не хватает, это предложение к контракту (ниже), а не отдельный метод для одной игры. Внутри игр и на телефонах обёртки ещё не запускались.

Владение (`docs/contracts/work-ownership.md`): контракт, ABI, жизненный цикл и общие обёртки ведёт ChatGPT. Обёртки под Web и Unity ведёт Claude.

## Состав
| Путь | Что это |
|---|---|
| `web/` | `@ar-map/sdk-web`: `SpatialSession` из контракта (`MarkerSpatialSession implements SpatialSession`), типы контракта, перевод поз в оси движка. |
| `unity/com.armap.sdk/` | UPM-пакет для Unity 6: `ISpatialSession` с теми же правилами на C# (сборка `ArMap.Sdk.Core` без UnityEngine), перевод позы картинки AR Foundation в рамку метки marker-core, `UnityConvert` (`ArMap.Sdk.Unity`). |
| `unity/CoreTests/` | NUnit-тесты движко-независимой части через `dotnet test`, без лицензии Unity. |
| `vectors/engine-frames-v1.json` | Общие векторы TS/C#: перевод ar-map (правая система, +Y вверх) в левую систему движка (+Y вверх, +Z вперёд). |

## Один API на обеих платформах
| Контракт sdk-v1 | Web (TS) | Unity (C#) |
|---|---|---|
| `capabilities()` | `capabilities()` | `Capabilities()` |
| `subscribePose` / `subscribeState` → отписка | функция отписки | `IDisposable` |
| `localize(input, signal)` | `Promise`, `AbortSignal` | `Task`, `CancellationToken` |
| `createAnchor`, `resolveAnchor` | anchors-v2 через транспорт `contracts/sdk-anchor-client.mjs`, если заданы `context` и `anchors`; иначе `UNSUPPORTED` | то же через `IAnchorTransport`; `HttpAnchorTransport` — порт эталонного клиента на C# с теми же правилами |
| `nearbyAnchors`, `checkScene` | `UNSUPPORTED` (на сервере нет) | `Unsupported` |
| `stop()` | `Promise<void>`, повторный вызов безопасен | `StopAsync()` |
| вход провайдера (sdk-server-v1 §3) | `push(FrameSample)`, `tick(ms)` | `Push(FrameSample)`, `Tick(ms)`, `Pump()` в `Update` |
| VO как провайдер | `voFrameSample(out)`, `voCameraPose(out)` | `VoSource.Sample(...)` (то же отображение состояний; своего VO в Unity нет) |

Правила одинаковые и проверены одинаковыми тестами:
- **STANDARD**, когда платформа даёт трекинг мира (WebXR, другой SLAM, AR Foundation): поза комнаты держится, пока мир отслеживается. Потеря трекинга мира её сбрасывает, следующая фиксация открывает новую эпоху.
- **LIGHT marker-relative** без трекинга мира: поза есть, только пока видна метка. После этого она держится `freezeMs` (300 мс) как `limited`, затем `lost`. Экстраполяции нет.
- `calibrated: false`, `covariance6: null`. `consistent` означает согласие двух и более меток, а не подлинность.
- Доставляется только последнее состояние и последняя поза. После `stop` обработчики не вызываются, ожидающий `localize` отменяется.
- **VO как STANDARD.** Визуальная одометрия P0-07 подаётся как трекинг мира: рамка сессии = рамка VO = рамка карты. Камеру игра ставит по `voCameraPose` через тот же `poseToEngine` (графическая камера −Z вперёд становится камерой движка +Z вперёд). Подробно: `docs/testing/cross-module.md`.
- **Якоря (web).** С `context: MapContext` и `anchors` (транспорт из `createAnchorClient`) `createAnchor` шлёт `T_map_from_anchor` и сразу читает якорь обратно. `resolveAnchor` отклоняет запись другой ревизии или рамки (`REVISION_MISMATCH`). `stop()` обрывает запросы в полёте. Позу из рамки сессии переводит `anchorPoseFromSession`. FrameRef карты — `frameId`, а не `mapId`.

Оси: обе игры (Babylon.js по умолчанию и Unity) левые, с +Y вверх и +Z вперёд, поэтому перевод один: `S = diag(1,1,-1)`, `t' = S t`, `q' = (-qx, -qy, qz, qw)`. Сцена Babylon с `useRightHandedSystem = true` использует `handedness: 'rh'`.

## Как игра использует API (примеры, не часть пакетов)
Код ниже пишет сама игра, в своём репозитории. В пакетах SDK его нет.

Web (Babylon):
```ts
const session = new MarkerSpatialSession({ mapId, mapRevision, worldTracking: true });
session.subscribePose((e) => {
  const p = poseToEngine(e.pose);              // поза карты в координатах сцены
  root.position.set(...p.t);
  root.rotationQuaternion!.set(...p.q);
  root.setEnabled(e.tracking === 'tracking');
});
// каждый кадр: session.push({ captureMonotonicMs, world, fix: relocalize(bindings, observations) })
```

Unity:
```csharp
var session = new MarkerSpatialSession(mapId, mapRevision, worldTracking: true);
session.SubscribePose(e => {
    UnityConvert.MapPoseInUnity(e, out var pos, out var rot);
    contentRoot.SetLocalPositionAndRotation(pos, rot);
});
// Update(): session.Push(...); session.Pump();
```
Перевести позу в свои игровые понятия (корень ёлки в virtual-world, `PlaceFrame` в PetFriend) игра делает у себя.

## Предложения к контракту (для ChatGPT)
Пункты 1–6 закрыты в `docs/contracts/sdk-server-v1.md`. Обе обёртки переведены на эти формы (`MapContext`, `AnchorCreate`, `AnchorRecord`, `NOT_FOUND`, `NearbyQuery`, `SceneCheckRequest`).

Unity:
```csharp
var ctx = new MapContext(spaceId, mapId, frameId, mapRevision, generation);   // из GET head
var anchors = new HttpAnchorTransport(baseUrl, ctx, ct => tokenProvider.GetAsync(ct));
var session = new MarkerSpatialSession(ctx, anchors, worldTracking: true);
var mapFromAnchor = MarkerSpatialSession.AnchorPoseFromSession(lastEstimate, sessionFromObject);
var a = await session.CreateAnchorAsync(new AnchorCreate { Pose = mapFromAnchor, IdempotencyKey = key });
```

## Ограничения
- Не запускалось в играх и на телефонах.
- Слой Unity (`UnityConvert`) в CI не компилируется, потому что нужна лицензия Unity. Локально он собран против заглушек UnityEngine.
- В Unity нет согласия нескольких меток: `RoomFix.FromSingleMarker` всегда `unverified`.
- `HttpAnchorTransport` проверен на заготовленных ответах (те же случаи, что у эталонного клиента). С настоящим сервером его гоняет только web-цепочка `tests/integration`. CORS и настоящий провайдер токенов не реализованы.
- Подключение к PetFriend всё ещё упирается в ADR-043 в petfriend-docs («своя платформа позиционирования не строится»).

## Проверка
```bash
cd sdk/web && npm ci && npm run typecheck && npm test        # 34 теста
cd sdk/unity/CoreTests && dotnet test                         # 30 тестов
```
Сквозные цепочки с сервером и Postgres: `tests/integration`, см. `docs/testing/cross-module.md`.
