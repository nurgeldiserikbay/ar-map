# Пример Unity-проекта с AR Map SDK

Пустой проект Unity 6.3 LTS (6000.3.28f1), который подключает `com.armap.sdk` из этого репозитория по локальному пути (`Packages/manifest.json`). Нужен, чтобы проверять SDK в настоящем Unity, а не только ядро через dotnet.

- `Assets/ArMapSample/MapAnchorFollower.cs`: минимальный пример. Объект стоит на якоре карты: поза AR Map переводится в оси Unity через `UnityConvert.MapPoseInUnity`.
- Тесты EditMode лежат в пакете (`sdk/unity/com.armap.sdk/Tests/Editor`) и подключены через `testables`. Они проверяют, что преобразование SDK совпадает с математикой `Quaternion`/`Vector3` самого Unity.

Запуск у себя: открыть папку в Unity Hub (Unity 6000.3.x; Unity 6.0 LTS с октября 2026 только для платных лицензий Industry/Enterprise), затем Window → General → Test Runner → EditMode → Run All.

В CI: workflow `.github/workflows/unity.yml` (game-ci). Ему нужна бесплатная лицензия Unity Personal в секретах репозитория: `UNITY_LICENSE` (содержимое файла `.ulf`), `UNITY_EMAIL`, `UNITY_PASSWORD`. Без секретов задача пишет, что Unity не запускался, и ничего не проверяет.
