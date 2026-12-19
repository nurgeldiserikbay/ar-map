# Как подключить игру к AR Map

Для разработчиков игр (Virtual World, PetFriend и следующих). Игра берёт готовый пакет SDK и пользуется только им: своего трекинга, метки, перевода осей и геометрии комнаты в игре не пишут. Код, привязанный к конкретной игре, в AR Map не добавляется.

Состояние на 2026-12-16: всё ниже проверено на компьютере (синтетические сцены, браузер с поддельной камерой, Unity в CI). **На телефонах SDK ещё не проверялся**: точность и скорость на A51 и Redmi Note 13 Pro появятся после замеров.

## 1. Пакеты

Правила совместимости для интеграции игр: [compatibility-v1.md](../contracts/compatibility-v1.md). Документированные v1-интерфейсы сохраняются; несовместимые изменения требуют отдельной версии. Экспериментальные возможности и готовность устройств проверяются отдельно.

Сборка из ветки `main` после каждого изменения публикуется в пре-релиз `sdk-latest` с постоянными ссылками:

| Платформа | Файл | Что внутри |
|---|---|---|
| Веб (Babylon, three.js, без движка) | [ar-map-sdk-web.tgz](https://github.com/nurgeldiserikbay/ar-map/releases/download/sdk-latest/ar-map-sdk-web.tgz), `.sha256`, `ar-map-sdk-web.BUILD.json` | npm-пакет `@ar-map/sdk-web`: ES-модули, воркер трекинга с ядром C++ (WebAssembly внутри, отдельной загрузки нет), типы TypeScript |
| Unity 6 (Android arm64) | [com.armap.sdk.tgz](https://github.com/nurgeldiserikbay/ar-map/releases/download/sdk-latest/com.armap.sdk.tgz), `.sha256`, `com.armap.sdk.BUILD.json` | UPM-пакет `com.armap.sdk` с нативной библиотекой трекера `Plugins/Android/arm64-v8a/libar_map_core.so` |

Пакет закрепляют в репозитории игры, а не берут «последний» при каждой сборке:
1. Скачать файл и `.sha256`, сверить (`sha256sum -c`).
2. Положить пакет в репозиторий игры (например `vendor/`) и закоммитить. Коммит AR Map, из которого он собран, записан в `BUILD.json` и в версии пакета (`0.1.0-<8 знаков коммита>`).
3. Обновлять отдельным изменением: новый пакет, прогон тестов игры, проверка на телефоне.

Веб: `npm install ./vendor/ar-map-sdk-web.tgz` (в `package.json` появится `"@ar-map/sdk-web": "file:vendor/ar-map-sdk-web.tgz"`).
Unity: Window → Package Manager → «+» → Install package from tarball, или в `Packages/manifest.json`: `"com.armap.sdk": "file:../vendor/com.armap.sdk.tgz"`.

Минимальные рабочие примеры: веб — [`examples/web-minimal`](../../examples/web-minimal) (страница без сборщика: камера, трекинг, состояние, кубик на метке; CI проверяет его на только что собранном пакете); Unity — [`examples/unity-sample`](../../examples/unity-sample) (`PhoneTest.cs`, из него собирается тестовое приложение для телефона).

## 2. Система координат

- **Карта = напечатанная метка.** ArUco `ARUCO_MIP_36h12`, номер 0–249 (по умолчанию 0), сторона чёрного квадрата задаётся в метрах (по умолчанию 0,15). Метка лежит на полу. Её центр — начало координат, пол — плоскость y = 0.
- Единицы — метры. Внутри SDK оси правые, Y вверх (`ar-map/local-rh-y-up/v1`). Babylon и Unity левые: переводить оси **только на границе с движком** — `poseToEngine(pose, 'lh')` в вебе, `EngineFrames.ToUnity` в Unity (камеру `ArMapNativeCamera` ставит сама).
- Положения предметов игра хранит в системе метки (`T_map_from_object`, метры). Когда игрок снова открывает игру и видит ту же метку, система та же: предметы встают на прежние места без отдельной «релокализации».

## 3. Веб: основной цикл

```js
import { startVoTracking, MarkerSpatialSession, RenderPoseFilter, voFrameSample, voCameraPose, poseToEngine } from '@ar-map/sdk-web';

const session = new MarkerSpatialSession({ mapId: 'room', mapRevision: '1', worldTracking: true });
const filter = new RenderPoseFilter();
const tracking = await startVoTracking({ video, marker: { id: 0, sizeM: 0.15 }, width: 640 });
tracking.onGyro((t, w) => filter.pushGyro(t, w));
tracking.onFrame((f) => {
  session.push(voFrameSample(f.out));                          // одно состояние трекинга для игры
  filter.push(f.out.tMs, voCameraPose(f.out), performance.now());
  K = f.K;                                                      // параметры камеры (пиксели обработки)
});
// В кадре рендера (Babylon: scene.onBeforeRenderObservable):
const pose = filter.at(performance.now());                      // карта ← камера, камера смотрит вдоль −Z
if (pose && (session.state === 'tracking' || session.state === 'limited')) {
  const e = poseToEngine(pose, 'lh');                           // оси движка (Babylon/Unity), камера вдоль +Z
  camera.position.set(e.t[0], e.t[1], e.t[2]);
  camera.rotationQuaternion.set(e.q[0], e.q[1], e.q[2], e.q[3]);
}
```

- Трекинг работает в своём воркере, главный поток не ждёт. Поза приходит 15–24 раза в секунду, `RenderPoseFilter` даёт позу на каждый кадр рендера (прогноз по гироскопу, плавное гашение поправок).
- Угол обзора камеры движка — по `K` из кадра: вертикальный `2·atan(K.height / (2·K.fy))`. Если видео показано с `object-fit: cover`, учесть обрезку (так сделано в Virtual World, `modes/arMap.ts`).
- Без указанного `hfovDeg` угол обзора оценивается по виду метки (нужно немного поводить телефоном). Если угол известен для модели телефона, его лучше передать.
- **Потеря трекинга:** при `lost` предметы, привязанные к комнате, не показывать и не давать ставить новые. Для подсказок игроку использовать `WorldTrackingMonitor` (отдельная лёгкая точка входа `@ar-map/sdk-web/world-tracking`): он не дёргает интерфейс на коротких провалах.
- На телефоне с ARCore игра может оставить WebXR для позы камеры, а AR Map использовать как общий слой состояния (`xrWorldTracking` → `WorldTrackingMonitor`) и для всего, что ниже.

### Старт без метки (issue #318)

Без `marker` карта начинается с пола: игрок наводит телефон на пол с рисунком и водит им влево-вправо, пока SDK измеряет масштаб по акселерометру (нужен IMU; подробно — [markerless-start.md](../markerless-start.md)).

```js
const tracking = await startVoTracking({ video, width: 640 });   // без marker
tracking.onFrame((f) => {
  session.push(voFrameSample(f.out));        // до готовности: limited, без позы комнаты
  const st = f.out.start;                    // { phase: 'searching' | 'measuring' | 'ready', hint, scaleSigma, ... }
  showHint(st.phase === 'ready' ? null : st.hint);   // 'move-sideways', 'low-texture', 'too-dark', 'point-at-floor', ...
  canPlace = voReady(f.out);                 // ставить предметы только когда true
});
```

Пол — y = 0, единицы — метры после готовности (`scaleSigma` — 1σ масштаба). Начало координат — точка пола под телефоном в момент старта; в следующей сессии это будет другое место (узнавание комнаты — отдельная тема). Метку можно передать вместе с `markerless: true`: если она видна при старте, карта начнётся с неё.

### Контроль остановки кадров и профили устройств

Для браузерной игры, в том числе Virtual World, из `@ar-map/sdk-web` доступны `DEVICE_PROFILES` и `profileById(id)`. Начальные настройки (не подтверждённые замерами):

```js
import { profileById, WorldTrackingMonitor, voWorldTracking, startVoTracking } from '@ar-map/sdk-web';

const profile = profileById('galaxy-a51'); // также redmi-note-13-pro-4g, default, desktop
const tracking = await startVoTracking({
  video, marker: { id: 0, sizeM: 0.15 },
  width: profile.width,
  adaptive: { targetFps: profile.targetFps, startLevel: profile.startLevel },
});
const monitor = new WorldTrackingMonitor(performance.now(), { maxSampleAgeMs: 700 });
tracking.onFrame(f => monitor.update(performance.now(), voWorldTracking(f.out.state)));

// В каждом кадре рендера, даже если worker больше не присылает кадры:
const freshState = monitor.state(performance.now());
// Требовать freshState === 'tracking' для размещения предметов.
// При lost или initializing скрывать привязанный к миру контент и сбрасывать прогноз позы.
```

`maxSampleAgeMs` — необязательный параметр; без него сохраняется прежнее поведение монитора. 700 мс — стартовый порог для интеграции, а не измеренная характеристика устройств. Следить за состоянием нужно в цикле рендера, а не только в `onFrame`.

`onError` сообщает об ошибках кадров/запросов и аварии воркера. При аварии runtime освобождает свои ресурсы; для повторного запуска создать новый runtime. `stop()` можно вызывать повторно, он отменяет ожидающие запросы. Поток камеры, переданный через `stream`, остаётся собственностью игры.

### Комната

Запросы `roomGeometry()` и `scanCoverage()` завершаются значением `null` при ошибке, превышении 10 секунд, сбросе или остановке runtime. Ошибка/тайм-аут также сообщаются в `onError`. Не трактовать `null` как свободную комнату: сохранить последнюю подтверждённую геометрию только пока она пригодна для использования, иначе считать пространство неизвестным. Поздний ответ на отменённый запрос игнорируется.


`await tracking.roomGeometry()` (раз в 2–3 секунды, не каждый кадр) возвращает пол, стены, мебель и сетку свободного пола в системе метки. Дальше:
- `roomColliders(g, { handedness: 'lh' })` — боксы для физики движка (пол, стены, мебель);
- `roomOccluderMesh(g, { handedness: 'lh' })` — сетка, которая прячет виртуальное за настоящими стенами и мебелью (рисовать только в буфер глубины);
- `floorSpot(g, x, z, r)` → `free` / `blocked` / `unknown` — можно ли поставить предмет;
- `buildNavGrid(g, { agentRadiusM })`, `findPath(nav, from, to)` — путь персонажа по свободному полу;
- `tracking.scanCoverage()` — какую часть комнаты карта уже видела и подсказка «пройдите туда»;
- `roomChanges(before, after)` — что в комнате передвинули между визитами.
- `arrangeRoom(g, items, { keepReachable, hints })` — расставить предметы игрока в настоящей комнате (у стен, в углы, не перекрывая проход); подсказки стиля может дать ИИ-модель (`arrangePrompt` → модель игры → `parseArrangeHints`).

**Готовый пример — игра «Светлячки»** (`prototypes/visual-tracking/src/room-game.ts`, играется в `demo.html` без телефона): питомец бегает по пути `findPath` вокруг настоящей мебели и расставленных предметов (их следы на полу становятся препятствиями), светлячки висят вне мебели (проверка по `roomColliders`), всё виртуальное прячется за комнатой, робот-пылесос гонится за питомцем по той же сетке. Правила без движка, их можно взять как образец, как связать функции комнаты в одну игру.

### Свет, тени, рука

- `@ar-map/sdk-web/light`: `LightEstimator` (цвет и яркость света по видео, направление главного источника, сферические гармоники), `shadowSettings`, `floorShadow` — см. [docs/light.md](../light.md).
- `@ar-map/sdk-web/hand-occlusion`: `HandOcclusion` — рука закрывает виртуальные предметы. Сегментатор (MediaPipe и т. п.) выбирает игра, SDK делает из маски карту глубины — см. [docs/hand-occlusion.md](../hand-occlusion.md).

### Улица и GPS

`startVoTracking({ ..., outdoor: true })` — режим для улицы (в комнатах не включать). `alignMapToEnu(fixes, compass)` привязывает систему метки к GPS и северу (с оценкой погрешности) — см. [docs/outdoor.md](../outdoor.md).

## 4. Unity

Компоненты (`com.armap.sdk`, пространство имён `ArMap.Sdk.Unity`):

| Компонент | Зачем |
|---|---|
| `ArMapNativeCamera` | Телефоны без ARCore: камера → метка → нативный трекер (в своём потоке), ставит камеру сцены. `Available` / `UnavailableReason` — есть ли трекер на этом устройстве |
| `ArMapArCoreMarkerSession` (сборка `ArMap.Sdk.ARFoundation`, нужен AR Foundation 6) | Телефоны с ARCore: поза от ARCore, метку AR Map находит наш детектор в кадре ARCore. Система карты та же, что у `ArMapNativeCamera`, поэтому одна раскладка игры работает в обоих режимах. Библиотека эталонных картинок не нужна. Корень контента кладут под `XROrigin.TrackablesParent` |
| `ArMapArFoundationSession` (то же) | Вариант для меток из библиотеки картинок AR Foundation (`ARTrackedImageManager`), в том числе для нескольких меток на стенах |
| `ArMapContentRoot` | Корень игрового контента: держит его в системе метки, прячет при потере трекинга |
| `ArMapNativeRoom`, `ArMapRoomObjects` | Комната: коллайдеры, окклюдер, `FloorSpotAt`, `FindPath` |
| `ArMapLight`, `ArMapHandOccluder`, `ArMapScanGuide`, `ArMapGeo` | Свет, окклюзия рукой, подсказка обхода комнаты, GPS |

**С чего начать в Unity-игре** (PetFriend; AR Dragons, если она на Unity; следующие игры): скопировать [`MinimalArGame.cs`](../../examples/unity-sample/Assets/ArMapSample/MinimalArGame.cs). Это один компонент на пустом объекте. На телефоне с ARCore он запускает `ArMapArCoreMarkerSession`, без ARCore — `ArMapNativeCamera`. Игра кладёт свои объекты под `Content` в координатах карты, например кубик на метке: `localPosition = (0, 0.05, 0)`. При потере трекинга объекты скрыты. Настройки сборки (ARCore «Optional», IL2CPP ARM64, Input System) — как в `Editor/PhoneTestBuild.cs`.

Тестовое приложение с обоими режимами и всеми замерами — `examples/unity-sample/Assets/ArMapSample/PhoneTest.cs`. В нём же кнопки «Расставить предметы» (`ArMapRoomObjects.Arrange` / `PlaceArranged`) и «Игра: светлячки» (`FireflyGame.cs` + `PhoneTest.Game.cs`: касание пола → путь `RoomNavGrid`, скрытие за комнатой через `Physics.Linecast` по коллайдерам `BuildColliders`). В режиме «Сравнить с ARCore» зелёный кубик ставит `ArMapArCoreMarkerSession`, тот же путь, что у игры. Нативная библиотека есть только для Android arm64: в редакторе `ArMapNativeCamera.Available` = false, это нормально.

## 5. Сервер: общие якоря и доступ

Чтобы предметы видели другие игроки и другие телефоны, нужны серверные якоря AR Map и подписанный обмен токенов с бэкендом игры. Это отдельный шаг, он не нужен для первого запуска: [game-integration-quickstart.md](game-integration-quickstart.md), контракт `docs/contracts/sdk-server-v1.md`. Закрытый ключ игры живёт только на её сервере, в клиент не попадает.

## 6. Что проверить в игре перед выпуском

- Метка распечатана в масштабе 100 %, чёрный квадрат ровно той стороны, что передана в SDK.
- Нет доступа к камере → понятное сообщение и режим без AR.
- Потеря трекинга → предметы скрыты, ставить нельзя, подсказка игроку. Возврат к метке → предметы на прежних местах.
- Телефоны: A51 (есть ARCore) и Redmi Note 13 Pro (нет ARCore) — точность (см на метре пути), дрожание, кадры в секунду, время кадра трекера. В тестовом приложении AR Map это видно на экране.
