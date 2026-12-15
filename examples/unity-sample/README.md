# Пример Unity-проекта с AR Map SDK

Пустой проект Unity 6.3 LTS (6000.3.28f1), который подключает `com.armap.sdk` из этого репозитория по локальному пути (`Packages/manifest.json`). Нужен, чтобы проверять SDK в настоящем Unity, а не только ядро через dotnet.

- `Assets/ArMapSample/MapAnchorFollower.cs`: минимальный пример. Объект стоит на якоре карты: поза AR Map переводится в оси Unity через `UnityConvert.MapPoseInUnity`.
- Тесты EditMode лежат в пакете (`sdk/unity/com.armap.sdk/Tests/Editor`) и подключены через `testables`. Они проверяют, что преобразование SDK совпадает с математикой `Quaternion`/`Vector3` самого Unity.

Запуск у себя: открыть папку в Unity Hub (Unity 6000.3.x; Unity 6.0 LTS с октября 2026 только для платных лицензий Industry/Enterprise), затем Window → General → Test Runner → EditMode → Run All.

В CI: workflow `.github/workflows/unity.yml` (game-ci). Ему нужна бесплатная лицензия Unity Personal в секретах репозитория: `UNITY_LICENSE` (содержимое файла `.ulf`), `UNITY_EMAIL`, `UNITY_PASSWORD`. Без секретов задача пишет, что Unity не запускался, и ничего не проверяет.

## Приложение для проверки на телефоне (без ARCore)

`Assets/ArMapSample/PhoneTest.cs` — измерительное приложение для Android-телефонов без ARCore (нативный трекер): спрашивает доступ к камере, находит напечатанный маркер (ARUCO_MIP_36h12, id 0, чёрный квадрат 15 см, лежит на полу), дальше держит положение по комнате и строит комнату. На экране: состояние слежения и откуда поза (маркер / карта комнаты / нашёл себя заново), точки в кадре, кадры в секунду, стены/предметы/свободный пол, маленькое окно камеры и 3D-вид (кубик на маркере, сетка 1 м на полу). Кнопки: «Запись» (файл для прогона трекера на компьютере, см. docs/native-tracker.md), «Гироскоп», «Сначала».

APK собирает `.github/workflows/phone-test-apk.yml` (после каждого изменения в main и вручную): нативное ядро собирается NDK и кладётся в `Plugins/Android/arm64-v8a` пакета, затем Unity собирает APK методом `ArMapSample.Editor.PhoneTestBuild.Build` (сцена создаётся этим методом, в git её нет). Артефакт `armap-phone-test-<sha>` в Actions; подпись отладочная, только для теста. Нужен тот же `UNITY_LICENSE`, что и для тестов.
