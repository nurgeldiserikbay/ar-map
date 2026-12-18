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

## Сборка для игр (web): `@ar-map/sdk-web` одним пакетом
Игры не копируют исходники ar-map. Они берут готовую сборку, закреплённую на проверенном коммите:
```bash
cd bindings/web && npm ci && npm run build:wasm      # ядро C++ → WebAssembly (нужен emsdk 7.0.5)
cd ../../prototypes/marker-core && npm ci
cd ../../sdk/web && npm ci && npm run build:bundle   # → sdk/web/dist
npm run e2e                                          # сборка в Chromium с поддельной камерой
```
В `dist/`: `ar-map-web.js` (ESM, ~64 КБ, ~20 КБ gzip), воркер трекинга с ядром C++ внутри (~208 КБ, ~85 КБ gzip, грузится только при запуске трекинга), типы `ar-map-web.d.ts`, `BUILD.json` (коммит, признак незакоммиченных правок, размеры, есть ли ядро WASM). Состав: всё из `src/` плюс
- `startVoTracking({ video, marker: { id, sizeM } })` — встраиваемый рантайм визуальной одометрии для телефонов без WebXR / ARCore (`prototypes/visual-tracking/src/runtime.ts`): камера → воркер (метка + VO + IMU, адаптивное качество) → `onFrame`. Результат подаётся в сессию через `voFrameSample` / `voCameraPose`;
- `markerSvg(id)` — метка ArUco 36h12 для печати.

Первая игра на этой сборке — virtual-world (`vendor/ar-map-web`, режим AR Map). План и состояние: `docs/integration/virtual-world.md`.

## Один API на обеих платформах
| Контракт sdk-v1 | Web (TS) | Unity (C#) |
|---|---|---|
| `capabilities()` | `capabilities()` | `Capabilities()` |
| `subscribePose` / `subscribeState` → отписка | функция отписки | `IDisposable` |
| `localize(input, signal)` | `Promise`, `AbortSignal` | `Task`, `CancellationToken` |
| `createAnchor`, `resolveAnchor` | anchors-v2 через транспорт `contracts/sdk-anchor-client.mjs`, если заданы `context` и `anchors`; иначе `UNSUPPORTED` | то же через `IAnchorTransport`; `HttpAnchorTransport` — порт эталонного клиента на C# с теми же правилами |
| изменение и удаление якоря (anchor-lifecycle-v1) | `updateAnchor(id, {anchorVersion,t,q})`, `deleteAnchor(id, anchorVersion)`; транспорт с `update`/`remove` | `UpdateAnchorAsync`, `DeleteAnchorAsync`; транспорт `IAnchorEditTransport` (`HttpAnchorTransport`) |
| синхронизация якорей (spatial-sync-client-v1) | `sync` из `createSpatialSyncClient`; `syncAnchors()`, `anchorSnapshot()`, `startAnchorSync(handler)`, `requestAnchorSync()` | `ISpatialSyncTransport` (`HttpSpatialSyncClient` — порт эталонного клиента); `SyncAnchorsAsync`, `AnchorSnapshot`, `StartAnchorSync`, события через `Pump()` |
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
- **Изменение и удаление якорей.** Это compare-and-set: передаётся `anchorVersion`, который игра видела последним (он есть в `AnchorRecord`), и текущая ревизия карты из контекста. Если якорь или карта уже изменились, приходит `CONFLICT`. Повторов нет: игра перечитывает якорь и решает сама. Повтор удаления с той же версией на той же ревизии проходит. После правки сессия сразу будит цикл синхронизации.
- **Синхронизация.** `syncAnchors()` делает один проход эталонного клиента: базовый курсор ленты изменений, полный список якорей, затем догоняющие изменения. Одновременные вызовы делят один проход. Пока проход идёт или после ошибки, список якорей пустой: устаревшие позы не показываются. Фоновый цикл `startAnchorSync` опрашивает раз в 3 с ±20 %. После временных ошибок пауза растёт вдвое до 60 с, после лимита запросов — 60 с. Окончательные ошибки останавливают цикл: `REVISION_MISMATCH` (новая генерация карты), `UNAUTHORIZED`, нехватка ёмкости клиента. После них игра создаёт новую сессию с новым контекстом. В Unity у цикла нет своих таймеров и потоков: его ведёт `Pump()`, и события приходят там же, в главном потоке. `stop()` закрывает транспорт синхронизации. Снимки нельзя сохранять на диск.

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
Или готовый компонент пакета `ArMapContentRoot` (`com.armap.sdk`, Runtime/Unity): повесить на корень контента, разложенного в координатах комнаты, и вызвать `root.Bind(session)`. Он сам двигает корень по позе комнаты, мягко сглаживает мелкие поправки (`smoothingSeconds`), сразу перескакивает после потери и на скачках больше `snapDistanceM`, прячет контент, пока комнаты нет (`showWhileLimited` решает, показывать ли при `Limited`), и вызывает `Pump()` у `MarkerSpatialSession` (`pumpSession`). Проверен в настоящем Unity (`Tests/Editor/ContentRootTests.cs`).

Реальная комната в Unity (`room-geometry-v0`, черновой формат): `RoomGeometry.FromJson(json)`, затем `ArMapRoomObjects.BuildColliders(root, g)` — статичные BoxCollider пола, стен и мебели (виртуальные предметы падают на настоящий пол и упираются в диван); `ArMapRoomObjects.BuildOccluderMesh(g)` — невидимая сетка стен и мебели для перекрытия (материал только в глубину, двусторонний, рисовать первым — выбирает игра); `ArMapRoomObjects.FloorSpotAt(g, pos, r)` — свободно ли место на полу. `RoomNavGrid.Build(g)` и `ArMapRoomObjects.FindPath(nav, from, to, y)` — путь по настоящему полу в обход мебели и стен (для питомца или персонажа), `CanStand` — можно ли стоять в точке. `RoomChanges.Compare(before, after)` — что изменилось между двумя визитами (появилось, убрали, передвинули). C#-версия сверяется с веб-версией по общему эталону `sdk/vectors/room-geometry-v0.json`.

**Авторасстановка предметов игрока** (`room-arrange-v0`, черновой формат). Веб: `arrangeRoom(geometry, items, options)` — для каждого предмета (размер, вид: `wall` спиной к стене, `corner` в угол, `center` в середину, `floor` в сторону; место перед ним `frontClearM`) поза на настоящем полу: не в стенах и не в настоящей мебели, предметы не перекрываются, проход шириной `walkwayM` (0,6 м) не разрезается, точки `keepReachable` (дверь, игрок) остаются связаны; не поместилось — в `skipped` с причиной (`no-space`, `walkway`). Стены — отрезки (увиденная часть плюс 0,3 м), поэтому в Г-образной комнате используются оба крыла; не поместившийся предмет получает вторую попытку в другом порядке (сначала он), побеждает порядок, где поставлено больше. Пол, который трекер ещё не видел: `unknown` = `avoid` (по умолчанию, не больше половины предмета), `allow`, `blocked`. Стиль от ИИ по желанию: `arrangePrompt(geometry, items, wish)` → вызов любой языковой модели самой игрой (ключ у игры, в SDK ключей нет) → `parseArrangeHints(ответ, items, geometry)` оставляет только правильные подсказки (стена, рядом с, лицом к, порядок, не ставить); `ARRANGE_HINTS_SCHEMA` — схема ответа для моделей со структурным выводом. Подсказки меняют только выбор, проверку проходит каждая поза. Unity: `ArMapRoomObjects.Arrange(g, items, options, keepReachable)` и `ArMapRoomObjects.PlaceArranged(parent, result, id => Instantiate(prefab))` (перед модели +Z), `RoomArrange.Prompt` / `RoomArrange.ParseHints`. C# сверяется с вебом по `sdk/vectors/room-arrange-v0.json`. Пример: `examples/room-arrange`. Инвентарь и покупки — в игре.

Свет комнаты в Unity: компонент `ArMapLight` (Runtime/Unity). Игра передаёт ему кадры камеры (`PushFrame(pixels, w, h, camera, timeMs)` — например, CPU-картинку AR Foundation или `WebCamTexture.GetPixels32`) и несколько раз в секунду вызывает `Apply()`. Он поворачивает `mainLight` к настоящему окну или лампе (когда пользователь осмотрелся), задаёт цвет, яркость и силу тени, а `RenderSettings.ambientProbe` заполняет по тому, что камера видела вокруг. Пока главный свет не найден, тень падает прямо вниз (мягкая контактная). `mapRoot` — объект с контентом комнаты (обычно `ArMapContentRoot`). Ядро без движка — `LightEstimator`, `LightSh`, `LightShadow` (точная копия веб-версии, общий эталон `sdk/vectors/light-v0.json`). Проверено только на синтетике и в Unity CI, не на телефонах.

Перекрытие рукой в Unity: компонент `ArMapHandOccluder` (Runtime/Unity, шейдер `ArMap/HandOccluder` в Runtime/Shaders). Игра сама запускает любую сегментацию человека или руки на маленьком кадре камеры и передаёт двоичную маску (`PushMask(mask, w, h)`, строки сверху вниз); на телефонах с картой глубины ещё `PushDepth((u, v) => метры)`. Компонент держит перед камерой невидимую карточку на расстоянии руки: она пишет только глубину там, где маска говорит «рука», и рисуется первой, поэтому виртуальные предметы за рукой не видны, а рука из картинки камеры видна. Без глубины считаются только пятна, входящие в кадр с края (как рука), на расстоянии вытянутой руки (`handGuessM`); старая маска гаснет сама. `screenToMaskUv` — если картинка камеры обрезана под экран. В сборке игры назначьте `occluderShader` (`Shader.Find` видит только шейдеры, включённые в сборку). Ядро без движка — `HandOcclusion`, `HandMask` (копия веб-версии, эталон `sdk/vectors/hand-occlusion-v0.json`). Только синтетика и Unity CI.

Подсказка для первого осмотра комнаты в Unity: компонент `ArMapScanGuide` (Runtime/Unity). Игра передаёт точки, которые видит камера (`SetPoints`: точки AR или точки карты, в мировых координатах Unity); ракурсы камеры он запоминает сам. `Coverage` — насколько комната осмотрена (сектора по 45°, близко и далеко, общий балл 0..1), `Hint` и событие `HintChanged` — что попросить игрока: смотреть сюда ещё (`KeepLooking`), отойти (`StepBack`), подойти (`StepCloser`), повернуться влево или вправо на `TurnDeg` градусов, или готово (`Done`). Текст и стрелки игра рисует сама. Ядро без движка — `ScanCoverage` (копия веб-версии, эталон `sdk/vectors/scan-coverage-v0.json`).

Привязка к Земле на улице в Unity: компонент `ArMapGeo` (Runtime/Unity). Пока игрок идёт, он собирает точки GPS (и показания компаса), сам или через `AddFix` / `AddCompass`, и находит, где лежит карта, с оценкой точности (`Alignment`: поворот, сдвиг, σ). Потом `WorldPositionOf(lat, lon)` ставит предмет в точку с координатами, `GeoOf(position)` даёт координаты точки, `NorthWorld()` — направление на север в Unity. Без компаса GPS нужен проход около 10 м. Всё считается на телефоне. Ядро без движка — `GeoAlign`, `Wgs84` (копия веб-версии, эталон `sdk/vectors/geo-align-v0.json`).
Перевести позу в свои игровые понятия (корень ёлки в virtual-world, `PlaceFrame` в PetFriend) игра делает у себя.

**AR Foundation (телефоны с ARCore/ARKit).** `ArMapArFoundationSession` (сборка `ArMap.Sdk.ARFoundation`, компилируется только если в проекте есть `com.unity.xr.arfoundation` ≥ 6.0): камеру ведёт AR Foundation, напечатанные маркеры из библиотеки `ARTrackedImageManager` привязывают AR-сессию к комнате. В инспекторе для каждого маркера указывается имя картинки, где он висит в комнате и его поворот. Результат — обычная `ISpatialSession` (STANDARD), её подхватывает `ArMapContentRoot` (положите его под trackables parent у `XROrigin`). Один маркер — привязка «без проверки», несколько согласных — «проверена», несогласные — конфликт (Limited). Логика без Unity — `WorldMarkerFusion` в ядре. На телефоне ещё не запускалось.

**Телефоны без ARCore (обычная камера).** `ArMapMarkerCamera` (Runtime/Unity): камера телефона (`WebCamTexture`) ищет напечатанные маркеры ArUco (тот же словарь ARUCO_MIP_36h12 и тот же детектор, что в веб-версии), гироскоп держит вид ровным. Получается `ISpatialSession` в режиме LIGHT: положение комнаты есть, пока маркер в кадре (и чуть-чуть после). Камера сцены стоит в начале координат и только поворачивается; контент — под `ArMapContentRoot`. В инспекторе: номер маркера, где он висит в комнате, размер печати, угол обзора камеры. Ядро без Unity: `ArucoDetector` (точный перенос js-aruco2, эталон `sdk/vectors/aruco-v0.json` — те же номера и углы до пикселя), `MarkerPoseSolver` (положение маркера по 4 углам), `CameraMarkerFusion`. Скорость детектора на компьютере (.NET 8, кадр 640×480 с ~25 похожими на маркер прямоугольниками): 7,5 → 4,4 мс; результат тот же бит в бит. На телефоне ещё не запускалось.

**Телефоны без ARCore с полным слежением (нативный трекер).** `ArMapNativeCamera` (Runtime/Unity): камера → детектор ArUco → уточнение углов до долей пикселя (`MarkerCornerRefiner`, перенос `refineMarkerCorners`) → трекер на C++ из `core/` (`NativeTracker`, библиотека `libar_map_core.so` в пакете из CI). Маркер задаёт карту; дальше трекер держит положение по фактуре комнаты, когда маркер ушёл из кадра, и сам находит себя после потери. Это `ISpatialSession` в режиме STANDARD: камера сцены двигается, контент под `ArMapContentRoot` стоит на месте. Без нативной библиотеки (например, в редакторе) `Available` = false, а `UnavailableReason` объясняет почему; тогда используйте `ArMapMarkerCamera`. Ядро без Unity: `NativeTrackingSource` (кадр → выборка для сессии; тест `CoreTests/NativeTrackingSourceTests` на настоящей библиотеке: пол с текстурой, маркер, потом 0,6 м без маркера — ошибка ≈ 1,3 см). Только синтетика, на телефоне ещё не запускалось. Гироскоп: `useGyro` (по умолчанию выкл.: оси `Input.gyro` и угол изображения `gyroImageAngleDeg` ещё не проверены на телефоне) — `NativeTracker.EnableImu` / `PushImu` (`AR_TRACKER_CAP_GYRO`), поворот предсказания между кадрами берётся из гироскопа; на синтетических стендах ошибка ниже в 7 сценах из 11 (docs/native-tracker.md).

**Комната без ARCore.** `ArMapNativeRoom` (Runtime/Unity) раз в `rebuildEverySeconds` (2 с) берёт точки карты нативного трекера (`NativeTracker.MapPoints`, `ar_tracker_map_points`, `AR_TRACKER_CAP_MAP_POINTS`) и в фоновом потоке строит комнату `RoomBuilder.Build` (C#-перенос `buildRoomGeometry`, эталоны `sdk/vectors/room-build-v0.json`): пол, стены, мебель, свободный пол. Если задан `roomParent`, держит под ним коллайдеры и (с `occluderMaterial`) меш-окклюдер; событие `RoomChanged`, `FloorSpotAt`, размеры для сверки рулеткой — `RoomSummary`. Точки есть только там, где у картинки есть фактура: гладкие стены и пол остаются «неизвестно», пока их не увидели. Только синтетика.

**Запись с телефона для разбора на компьютере.** `ArMapNativeCamera.StartRecording()` / `StopRecording()` (ядро: `ArfrRecorder`, `NativeTrackingSource.Recorder`) пишет в `Application.persistentDataPath/armap-ДАТА.arfr` всё, что получил трекер (серые кадры, углы маркеров, гироскоп/акселерометр) и что он ответил на телефоне. Это тот же формат ARFR2, что и у синтетических стендов: `core/tools/tracker_replay файл` прогоняет запись через трекер на компьютере (заголовок `"groundTruth":false`, ошибки — расстояние до ответа телефона; на одной сборке ≈ 0). Около 0,3 МБ на кадр 640×480, по умолчанию останавливается на 512 МБ. Файл показывает комнату пользователя: остаётся на телефоне, пока пользователь сам его не отправит.

**Комната на телефоне с ARCore.** `ArMapArCoreRoom` (сборка `ArMap.Sdk.ARFoundation`) берёт точки облака ARCore (`ARPointCloudManager`: id точки, позиция, уверенность ≥ `minConfidence`), переводит их в систему карты маркера и отдаёт тому же `ArMapNativeRoom` (через `ArMapNativeRoom.PointSource`), так что пол, стены, мебель, коллайдеры, окклюдер и `FloorSpotAt` одинаковы на телефонах с ARCore и без. Где карта: `contentRoot` (сессия AR Foundation с маркерами) или из кода `MapFromSession` (например, подгонка нашего трекера к ARCore). Сбор точек — ядро `PointCloudMap` (последняя позиция точки, число пакетов, в которых её видели, для `MinSeen`; сверх `MaxPoints` уходят давно не виденные). Тесты только синтетические, на телефоне ещё не запускалось.

**Проверка трекера без ARCore на телефоне с ARCore.** `ArMapArCoreReference` (сборка `ArMap.Sdk.ARFoundation`): каждый кадр ARCore (серая плоскость CPU-изображения и его внутренние параметры) идёт ещё и через детектор и нативный трекер, как на телефоне без ARCore, а поза камеры ARCore — эталон. Сравнение в ядре: `ReferenceComparison` (лучшая жёсткая подгонка мира ARCore к карте маркера по центрам камеры, метод Хорна; ошибка сейчас/средняя и масштаб трекера относительно метров ARCore), `NativeTrackingSource.Comparison` и `Step(..., referenceWorldFromCamera)`. `StartRecording()` пишет запись с позами ARCore (`ArfrRecorder.GroundTruthSource`, заголовок `"groundTruth":true,"gtFrame":"world"`); `tracker_replay` для таких файлов сам подгоняет миры и печатает ошибку, масштаб и постоянный поворот осей камеры (датчик vs экран). Только синтетика и CI, на телефоне ещё не запускалось.

**Нативный трекер (C++).** `NativeTracker` (Runtime/Core) — обёртка над `core/include/ar_map/tracker.h` (tracker ABI 1): серые кадры + маркеры из `ArucoDetector` → поза камеры в карте, заданной одним маркером (состояния Initializing/Tracking/Limited/Lost, неизвестная погрешность = null). `NativeTracker.IsAvailable(out why)` проверяет раскладку структур (`NativeTrackerAbi.LayoutProblem()`: размеры и смещения полей против `static_assert` в `core/src/tracker.cpp`), версию ABI и флаг возможности. Нужна нативная библиотека `ar_map_core` (Android: `libar_map_core.so`, собирается в workflow `core-android`); только 64-битные процессы. Dispose идемпотентен (SafeHandle). Сейчас умеет только позу по маркеру; визуальная одометрия будет следующими фазами. Тесты против настоящей библиотеки: `CoreTests/NativeTrackerTests.cs` (переменная `AR_MAP_CORE_LIB`, в CI обязательно).

## Предложения к контракту (для ChatGPT)
Пункты 1–6 закрыты в `docs/contracts/sdk-server-v1.md`. Обе обёртки переведены на эти формы (`MapContext`, `AnchorCreate`, `AnchorRecord`, `NOT_FOUND`, `NearbyQuery`, `SceneCheckRequest`).

Unity:
```csharp
var ctx = new MapContext(spaceId, mapId, frameId, mapRevision, generation);   // из GET head
var anchors = new HttpAnchorTransport(baseUrl, ctx, ct => tokenProvider.GetAsync(ct));
var sync = new HttpSpatialSyncClient(baseUrl, ctx, ct => tokenProvider.GetAsync(ct));
var session = new MarkerSpatialSession(ctx, anchors, sync, worldTracking: true);
var mapFromAnchor = MarkerSpatialSession.AnchorPoseFromSession(lastEstimate, sessionFromObject);
var a = await session.CreateAnchorAsync(new AnchorCreate { Pose = mapFromAnchor, IdempotencyKey = key });
var moved = await session.UpdateAnchorAsync(a.Id, new AnchorUpdate { AnchorVersion = a.AnchorVersion, Pose = newMapFromAnchor });
session.StartAnchorSync(e => {
    if (e.Snapshot != null) ShowAnchors(e.Snapshot.Anchors);       // полный список якорей карты
    else if (e.Final) RecreateSessionForNewContext(e.Error);         // REVISION_MISMATCH / UNAUTHORIZED
});
// Update(): session.Push(...); session.Pump();   // Pump и запускает опрос, и доставляет события
```

Web:
```ts
const session = new MarkerSpatialSession({
  context, worldTracking: true,
  anchors: createAnchorClient({ baseUrl, context, getToken }),
  sync: createSpatialSyncClient({ baseUrl, context, getToken }),
});
session.startAnchorSync((e) => {
  if (e.kind === 'snapshot') showAnchors(e.snapshot.anchors);
  else if (e.final) recreateSessionForNewContext(e.error);
});
await session.deleteAnchor(id, record.anchorVersion!);
```

## Ограничения
- Не запускалось в играх и на телефонах.
- Слой Unity (`UnityConvert`) в CI не компилируется, потому что нужна лицензия Unity. Локально он собран против заглушек UnityEngine.
- В Unity нет согласия нескольких меток: `RoomFix.FromSingleMarker` всегда `unverified`.
- C#-клиенты (`HttpAnchorTransport`, `HttpSpatialSyncClient`) проверены на заготовленных ответах (те же случаи, что у эталонных клиентов). Кроме того, в CI `cross-module` они гоняются против настоящего сервера на Postgres (`LiveServerTests`, фикстура `tests/integration/live-fixture.ts`). Настоящий провайдер токенов не реализован. Для браузера сервер должен разрешить origin игры (`MAP_CORS_ORIGINS`, PR #61).
- Клиента SSE (`spatial-stream-v1`) в SDK нет. Синхронизация опрашивает сервер. Уведомление из потока можно передать в `requestAnchorSync()`.
- Синхронизация держит до 10 000 якорей на карту (ограничение эталонного клиента). При превышении приходит окончательная ошибка, обрезанных данных нет.
- Подключение к PetFriend всё ещё упирается в ADR-043 в petfriend-docs («своя платформа позиционирования не строится»).

## Проверка
```bash
cd sdk/web && npm ci && npm run typecheck && npm test        # 45 тестов
cd sdk/unity/CoreTests && dotnet test                         # 43 теста + 1 против живого сервера (ARMAP_LIVE_SERVER)
```
Сквозные цепочки с сервером и Postgres: `tests/integration`, см. `docs/testing/cross-module.md`.

## Плавная поза на частоте рендера: RenderPoseFilter

Трекинг даёт позу 15–24 раза в секунду с задержкой ~40 мс, а игра рисует 60 кадров. `RenderPoseFilter` (`sdk/web/src/render-pose.ts`) убирает рывки между кадрами трекинга без кода в игре:

```ts
const filter = new RenderPoseFilter();            // mode 'predict' по умолчанию
vo.onFrame((f) => filter.push(f.out.tMs, voCameraPose(f.out), performance.now()));
scene.onBeforeRenderObservable.add(() => {
  const p = filter.at(performance.now());          // null — позы нет
  if (p) applyCamera(poseToEngine(p));
});
```

С гироскопом добавьте `vo.onGyro((t, w) => filter.pushGyro(t, w))`: поворот прогнозируется по гироскопу, на быстрых разворотах это убирает «занос». Режимы: `predict` (скорость + плавное гашение поправок, по умолчанию), `interpolate` (между двумя последними позами, на один кадр позже), `hold` (как раньше). Поправки больше 25 см или 15° применяются сразу. Параметры подобраны на синтетике: `npm run renderbench` в prototypes/visual-tracking (`--grid` — перебор). Результаты: `prototypes/visual-tracking/bench/results/render-synthetic-*.md`. На телефонах не мерилось.

## Единое состояние трекинга: WorldTrackingMonitor

У игры может быть несколько источников трекинга: WebXR, сторонний SLAM (8th Wall), VO ar-map. `sdk/web/src/world-tracking.ts` сводит их к одному состоянию для подсказок игроку: `initializing` (ещё не нашли), `tracking`, `limited`, `lost` (было, пропало).

- Адаптеры: `xrWorldTracking(frame.getViewerPose(space))`, `eighthWallWorldTracking(status)`, `voWorldTracking(out.state)`.
- `WorldTrackingMonitor`: `update(t, world)` на каждом кадре, `state(now)` при отрисовке. Ухудшение показывается через 400 мс, улучшение через 150 мс, поэтому подсказки не мигают.

Привязка к комнате по метке (`MarkerSpatialSession`) остаётся отдельным слоем поверх. В сборке для игр эти функции есть и отдельным маленьким модулем `@ar-map/sdk-web/world-tracking` (0,6 КБ gzip): его можно импортировать в код, который грузится всегда, не таща весь SDK.
