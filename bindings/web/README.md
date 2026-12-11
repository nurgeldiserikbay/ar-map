# core → WebAssembly (web adapter)

Сборка общего C++20 ядра (`core/`, C ABI v1) в WebAssembly и типизированная TypeScript-обёртка для веб-прототипов. Ядро не меняется: `CMakeLists.txt` здесь подключает `core/` как поддиректорию. Владелец: Claude (web wrapper по `docs/contracts/work-ownership.md`); ABI и контракты ведёт ChatGPT.

## Сборка
```bash
# один раз: emsdk (версия закреплена в CI, EMSDK_VERSION в .github/workflows/p0-02-p0-04.yml)
git clone --branch 7.0.5 https://github.com/emscripten-core/emsdk.git ~/emsdk
~/emsdk/emsdk install 7.0.5 && ~/emsdk/emsdk activate 7.0.5 && source ~/emsdk/emsdk_env.sh

cd bindings/web
npm ci
npm run build:wasm   # gen/ar_map_core.mjs + .wasm + .d.mts (не коммитятся)
npm test             # векторы, сверка с TS, ковариации, память
npm run build        # страница проверки → dist/ (на тестовом сайте: /core-wasm/)
npm run e2e          # страница в headless Chromium (нужен Playwright)
```

## Использование
```ts
import { loadArMapCore } from '../../bindings/web/src/index.ts';
const core = await loadArMapCore();               // в браузере .wasm берётся рядом с бандлом
const p = core.compose(sessionFromMap, mapFromAnchor);
const enu = core.convertPose('local', 'enu', p);  // ENU только для гео-привязки
```
Формы `Vec3`, `Quat`, `Pose {t, q}` совпадают с `prototypes/marker-core/src/math.ts`. Ненулевой статус ядра превращается в `ArCoreError` (`INVALID` / `RANGE`), частичных результатов нет. Один экземпляр на поток (общий scratch-буфер, вызовы без аллокаций). Страница с WASM должна разрешать `'wasm-unsafe-eval'` в `script-src` CSP: это разрешение только на компиляцию WebAssembly, `eval()` остаётся запрещён.

## Что проверено и что нет
- Модуль: 69 КБ `.wasm` с локальным BA и ядрами зрения, память фиксирована 32 МБ (рабочая память BA ≈ 150 Б на наблюдение, рабочая область зрения ≈ 13 МБ при кадре до 640×480), не растёт.
- Ядра зрения (`createVisionWorkspace`, C ABI `ar_klt_track`, `ar_tpl_*`, `ar_corners_detect`, `ar_pnp_refine`, дополнение к ABI v1): KLT с проверкой вперёд-назад, аффинные шаблоны, детектор Shi–Tomasi, уточнение позы PnP. Пирамиды текущего и предыдущего кадра и шаблоны живых треков лежат в памяти WASM между вызовами, каждый этап кадра — один вызов. `test/vision.test.ts` сверяет результаты с TS-эталоном `prototypes/visual-tracking/src/vision.ts` **бит в бит** (случайные текстуры, PnP с выбросами, короткий прогон трекера с одинаковыми позами на каждом кадре).
- Локальный BA (`bundleAdjust`, C ABI `ar_ba_solve`, дополнение к ABI v1): окно целиком за один вызов. `test/ba.test.ts` сверяет его с TS-эталоном `prototypes/visual-tracking/src/ba.ts` на 200 случайных окнах (≤ 1e-9). Замеры и сверка на стенде: `docs/p0-07-visual-tracking.md`.
- Все векторы `tests/contracts/frame-vectors.json` проходят через WASM; 5000 случайных поз совпадают с TS-реализацией marker-core (смещение ≤ 1e-9 м, поворот ≤ 1e-7 рад, ECEF/ENU ≤ 1e-6 м).
- Ковариационный ABI проверен теми же ожиданиями, что `core/test/uncertainty_test.cpp`.
- Скорость (Node 22, x86 в CI-подобной среде): одиночный `apply`/`compose`/`inverse` через WASM ≈ 0.2 мкс, в 1.5–2.5 раза медленнее чистого TS: копирование через границу JS↔WASM дороже самой арифметики. Вывод: мелкую математику поз прототипы оставляют в TS, в WASM переносить пакетную тяжёлую работу (трекинг, оптимизация), когда она появится в ядре.
- **Не проверено на телефонах.** Страница `/core-wasm/` на ar-map-proto.pages.dev даёт отчёт JSON для Galaxy A51 и Redmi Note 13 Pro.
