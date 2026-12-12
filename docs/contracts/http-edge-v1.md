# HTTP edge hardening v1 (CORS, trusted proxies, stream and upload limits, conditional map reads)
2026-12-12, Claude (по итогам аудита `docs/security/server-release-audit.md`). Расширяет request-limits-v1,
sdk-server-v1 и spatial-stream-v1; поведение по умолчанию (переменные не заданы) не меняется, кроме пунктов 4 и 5.

1. **CORS** (`MAP_CORS_ORIGINS`, по умолчанию выключен). Список точных origin через запятую, максимум 32:
   `https://host[:port]`, `http://` только для localhost/127.0.0.1/[::1]. Без `*`, путей и масок.
   Разрешённый origin получает `Access-Control-Allow-Origin: <origin>`, `Vary: Origin` и
   `Access-Control-Expose-Headers: x-map-revision, x-map-generation, x-map-sha256, etag, retry-after`
   на всех ответах, включая ошибки и SSE. `Access-Control-Allow-Credentials` не отправляется никогда (только Bearer).
   Preflight отвечается до аутентификации: 204 для разрешённого origin, методов GET/POST/PUT/PATCH/DELETE и заголовков
   `authorization, content-type, idempotency-key, x-map-generation, if-none-match` (не более 8), иначе 403. `max-age` 600 с.
   Сервис обмена утверждений (identity) по-прежнему отклоняет любой `Origin`: он только для серверов игр.
2. **Доверенные прокси** (`MAP_TRUSTED_PROXIES`, `IDENTITY_TRUSTED_PROXIES`, по умолчанию пусто = без доверия к
   `X-Forwarded-For`, как в request-limits-v1). Точные IP-адреса прокси через запятую, максимум 32, без подсетей.
   Только для соединения с такого адреса клиентом считается **самый правый** элемент `X-Forwarded-For`
   (его добавил наш прокси); левые элементы клиент может подделать и они игнорируются. Неверный или отсутствующий
   заголовок — используется адрес прокси. Прокси обязан дописывать адрес клиента, а не пропускать чужой заголовок как есть.
   Это только локальный лимит процесса; распределённый лимит на краю (WAF/CDN) всё равно нужен.
3. **Потоки** (`MAP_MAX_STREAMS` 1–64, по умолчанию 8; `MAP_MAX_STREAMS_PER_TOKEN` 1–64, по умолчанию 2;
   `MAP_MAX_STREAMS_PER_ACTOR` от `MAP_MAX_STREAMS_PER_TOKEN` до `MAP_MAX_STREAMS`, по умолчанию min(8, max(2, 4)) = 4).
4. **Слот потока занимается только после авторизации первой страницы** (admission + `read_spatial_feed`).
   Неизвестный, отозванный или не имеющий доступа токен получает 401/403/429 и не занимает ёмкость. Лимит на актора
   (миграция 021, `ar_map.stream_principal`) считает все сессии одного актора вместе: ключ — непрозрачный SHA-256
   от (проект, актор), он живёт только в памяти процесса. Превышение даёт 429 с `retry-after`. Лимит на процесс,
   а не на кластер: при нескольких репликах общий лимит — на краю.
5. **Условное чтение карты**: `GET …/head` отдаёт `ETag: "<sha256>"`. Запрос с `If-None-Match: "<sha256>"`
   (ровно один такой тег) проходит ту же авторизацию через `published_blob_metadata`; при совпадении — `304` с
   `x-map-revision`, `x-map-generation`, `x-map-sha256`, без тела и без чтения тела из БД. Иначе — обычный 200.
6. **Загрузки карт** (`MAP_MAX_UPLOADS` 1–16, по умолчанию 4): сверх лимита `503 BUSY` до чтения тела.
7. **Непредвиденные ошибки** логируются строкой `AR_MAP_INTERNAL <SQLSTATE|TypeError|Error>` без сообщения,
   параметров и токенов; ответ клиенту не меняется (`500 INTERNAL`).
Неверное значение любой переменной — отказ запуска (`AR_MAP_START_FAILED`).

Запуск в продакшене: `MAP_FORBID_DIRECT_ISSUANCE=1` — API не стартует (`DIRECT_ISSUANCE_ENABLED`), если какая-либо роль
с `LOGIN` может использовать `ar_map_identity` (прямой выпуск сессий без подписанного утверждения). Любое другое значение — ошибка конфигурации.
