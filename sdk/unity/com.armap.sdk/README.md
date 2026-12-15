# com.armap.sdk

Unity-обёртка контракта SDK v1 ar-map, одна для всех игр. Подробности: `sdk/README.md` в репозитории ar-map.

Подключение (Packages/manifest.json):
```json
"com.armap.sdk": "https://github.com/nurgeldiserikbay/ar-map.git?path=/sdk/unity/com.armap.sdk"
```

## Проверка в Unity

Тесты EditMode пакета (`Tests/Editor`; в `Tests/Editor/Core` — тесты ядра без движка, они же идут через dotnet в `sdk/unity/CoreTests`) запускаются в настоящем Unity через пример `examples/unity-sample` (Unity 6000.3.28f1) и workflow `.github/workflows/unity.yml`. Для CI нужна лицензия Unity Personal в секретах репозитория (`UNITY_LICENSE`, `UNITY_EMAIL`, `UNITY_PASSWORD`).
