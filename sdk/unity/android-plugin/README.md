# Android-библиотека ядра для пакета Unity

`libar_map_core.so` (arm64-v8a) не хранится в git: её собирает workflow `core-android` из `core/` (NDK r27c, android-23,
страницы 16 KiB) и сразу собирает готовый пакет UPM `com.armap.sdk-<версия>-<коммит>.tgz`, в котором библиотека лежит в
`Plugins/Android/arm64-v8a/` с этим `.meta` (только Android, ARM64; в редакторе и на других платформах выключена).

Как поставить: скачайте артефакт `com.armap.sdk-upm-<коммит>` со страницы запуска workflow «Core for Android» и в Unity
выберите Package Manager → «+» → «Install package from tarball…».

Без библиотеки пакет тоже работает: `NativeTracker.IsAvailable` вернёт false с причиной, остальное SDK от неё не зависит.
