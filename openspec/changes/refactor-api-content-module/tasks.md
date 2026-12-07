# Tasks

Предусловие: `refactor-api-service-foundation` выполнен; `make test` зелёный.

## 1. Проекция и каталог

- [ ] 1.1 Сделать `EventProjection`, `EventBatch` и `LocalEventSource` сервисами, убрать создание подключения в конструкторе `EventProjection`, передать соединение явно во всех тестах (`import.php`, `bitrix-draft-import.php`, `bitrix-snapshot-order.php`, `catalog-selection.php`, `registration-terms.php`, `publication-only.php` и прочие из манифеста с CMS-004). Проверка: поиск `new \PDO` и `new PDO` в `src/Content` пуст, тесты модуля зелёные.
- [ ] 1.2 Внедрить `EventProjection` и `SeatInventory` в `EventController`, а соединение — в `ImportStatusController`. Проверка: эталон ответов `/api/v1/events` (с фильтрами и `lang=en`), `/api/v1/events/{id}` (200, 404, 410), `/availability` и `/internal/bitrix/import-status/{id}` (200, 401) совпадает; `seats.php` и `catalog-selection.php` проходят.

## 2. Синхронизация

- [ ] 2.1 Перенести `bin/sync.php` и `bin/sync-loop.php` на команды с прежними режимами и кодами выхода, старые файлы оставить обёртками. Замерить время `--clock` до и после. Проверка: тест кодов 0, 2 и 3 (занятая блокировка, устаревшее поколение) в манифесте; время `--clock` укладывается в бюджет `timeout 5` с запасом; `bitrix-import.sh` проходит.
- [ ] 2.2 Проверить на тестовом стенде с Битриксом: правка вместимости и снятие с публикации видны на сайте не позднее минуты (CMS-005); при остановленном `export` статус синхронизации и сброс поколения отрабатывают, а доступ организатора закрывается (`organizer-sync-timeout.sh`, `organizer-minute.sh`). Проверка: протокол с интервалами и кодами.

## 3. Документы

- [ ] 3.1 Отметить модуль Content перенесённым в `apps/api/AGENTS.md` и `docs/architecture/overview.md`. Проверка: `make quality` и `make test` зелёные, в документах нет устаревшего описания `sync.php`.
