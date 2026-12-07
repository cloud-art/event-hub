# Tasks

Предусловия:

- `refactor-api-service-foundation` выполнен;
- `refactor-api-thin-controllers` выполнен: есть репозитории по образцу, обёртка `App\Infrastructure\Database\Transactions`, `RegistrationConfig`, сценарии `sql/compare.sh` и трассы операторов;
- `unify-db-migrations` выполнен: `EventProjection::migrate()` удалён, вызовов `new EventProjection()` без аргумента в compose-файлах и тестах нет (design D7);
- `make test` зелёный на исходной ревизии.

Номера S1–S15 и решения D1–D10 — из design. Материалы проверок хранятся в каталоге change, как в архивных `refactor-api-*`:

- `baseline/before`, `baseline/after` — эталон ответов;
- `sql/` — сравнение SQL;
- `stand/` — журналы стенда.

## 1. Эталон до изменений

- [ ] 1.0 Убедиться в предусловиях.
  - Проверка: поиск `migrate(` в `apps/api/src/Content/` пуст. Поиск `new EventProjection()` в compose-файлах, `infra/` и `apps/api/tests/` пуст. `make test` зелёный; число тестов записано.
- [ ] 1.1 На исходной ревизии снять эталон ответов в `baseline/before` скриптом `baseline/capture.sh` (заголовки и тело побайтно) на импорте из фикстуры экспорта (`export-fixture`, `CONTENT_SOURCE=bitrix`). Маршруты:
  - `/api/v1/events` без фильтров, с каждым фильтром, `seats=1`, `lang=en` и ошибкой фильтра (400);
  - `/api/v1/events/{id}`: 200 `ru`/`en`, 404, 410, 400 по `lang`;
  - `/api/v1/events/{id}/availability`: 200, 404, 410; плюс 200 при `CONTENT_SOURCE=mock`;
  - `/internal/bitrix/import-status/{id}`: 200 с ревизией, 200 `null`, 403 без токена и с неверным токеном;
  - ответы 400 и 403 повторить при пустом `DB_DSN`.
  - Проверка: каталог `baseline/before` содержит пары `.head`/`.body` для каждого случая, повторный запуск на той же ревизии даёт идентичные файлы.
- [ ] 1.2 Снять эталон синхронизации на изолированной схеме с фикстурой экспорта в `baseline/before/sync.txt`. Фиксируются stdout, stderr и код выхода `bin/sync.php`:
  - без аргумента: первый импорт;
  - повтор той же партии;
  - `--clock`;
  - `--import` с совпадающим и несовпадающим поколением;
  - `--invalidate`;
  - занятая блокировка;
  - `CONTENT_SOURCE=mock`;
  - недоступный `BITRIX_EXPORT_URL`;
  - пустой `DB_DSN`.

  После каждого шага фиксируются дампы `events` (`id, published, withdrawn, content, stream_url` по `id`), `bitrix_import_receipts`, `organizer_source`, `organizer_assignments`, а также трасса операторов PostgreSQL (`log_statement=all`, приём из D6 thin-controllers) для успешного импорта, отказа «не новее» и сбоя записи. Замерить время `--clock` (20 прогретых запусков, медиана и максимум).
  - Проверка: в `sync.txt` есть коды 0, 3, 0, 0, 2, 0, 2, 1, 1, 1 для перечисленных случаев. Повтор импорта не меняет дампы. Время `--clock` записано.
- [ ] 1.3 Извлечь SQL-фрагменты затронутых файлов (`EventProjection.php`, `ImportStatusController.php`, `EventController.php`, `bin/sync.php`) в `sql/before.txt` сценарием `sql/compare.sh` из thin-controllers.
  - Проверка: в `sql/before.txt` есть фрагменты S1–S10 и S12–S15 (S4 и S5 — по одному фрагменту на текст, S9 — все части собираемой строки); количество сверено с инвентарём design.

## 2. Конфигурация и репозитории

- [ ] 2.1 Добавить `App\Content\ContentConfig` (`bitrixSource`, `localSource`) и `App\Infrastructure\Bitrix\BitrixConfig` (`statusToken`, `exportUrl` с прежним значением по умолчанию) с чтением при обращении (D10). Перевести `RegistrationController` на `ContentConfig::bitrixSource()` и удалить `RegistrationConfig::bitrixContent()`.
  - Проверка: `make quality` зелёный. Тесты `registration-api.php` и `registration-flags.php` и архитектурный тест thin-controllers зелёные. Поиск `CONTENT_SOURCE` в `src/` находит только `ContentConfig`, `BITRIX_STATUS_TOKEN` — только `BitrixConfig` и ещё не переведённый `BitrixOrganizerController`.
- [ ] 2.2 Добавить `EventRepository` (S7–S10), `ImportReceiptRepository` (S6, S12), `OrganizerSourceRepository` (S1–S5, S13–S15) по образцу `refactor-api-thin-controllers` (D1), перенеся литералы побайтно.
  - Проверка: `make quality` зелёный. Фрагменты в репозиториях совпадают с `sql/before.txt` (окончательная сверка — 5.1).

## 3. Проекция и контроллеры

- [ ] 3.1 Перевести `EventProjection` на конструктор `(\PDO $db, ContentConfig $config)`, репозитории на этом соединении и `Transactions::run`/`rollbackWith` (D2):
  - убрать запасное подключение в конструкторе;
  - `catalogPoster` по умолчанию подставлять до `localize` (D8);
  - `LocalEventSource` сделать сервисом с `ContentConfig`;
  - `PrepareCommand` получает `EventProjection` и `LocalEventSource` через конструктор.
  - Проверка: тесты `import.php`, `bitrix-draft-import.php`, `publication-only.php`, `export-fixture-contract.php`, `capacity.php`, `catalog-atom.php`, `catalog-selection.php`, `registration-terms.php`, `account-events.php`, `organizer.php` и `bin-commands.php` (`prepare`) зелёные.
- [ ] 3.2 Заменить `new EventProjection($db)` во всех тестах на `new EventProjection($db, new ContentConfig())` без изменения проверок (D9).
  - Проверка: поиск `new EventProjection(` в `src/`, `tests/`, `infra/` и compose-файлах находит только вызовы с двумя аргументами. `git diff tests/` содержит только замену создания проекции и `use`. `make test` зелёный.
- [ ] 3.3 Внедрить в `EventController` ленивые `EventProjection`, `SeatInventory` и `ContentConfig`, в `ImportStatusController` — ленивый `ImportReceiptRepository` и `BitrixConfig` (D5). Обновить `config/services.yaml`.
  - Проверка: эталон 1.1 снят в `baseline/after` и совпадает с `baseline/before` побайтно (`diff -r` пуст), включая 400 и 403 при пустом `DB_DSN`. `seats.php`, `catalog-selection.php`, `connection-factory.php` зелёные.

## 4. Синхронизация

- [ ] 4.1 Добавить команду `eventhub:bitrix-sync` с режимами и кодами выхода из D4 на `OrganizerSourceRepository`, `EventProjection`, `ContentConfig` и `BitrixConfig`. Блокировка берётся на общем соединении вне транзакции и не снимается явно (D3). `bin/sync.php` сделать обёрткой `BinScript::run` с переводом прежних аргументов. `sync.sh` и `sync-loop.php` не менять.
  - Проверка: `git diff` по `bin/sync.sh` и `bin/sync-loop.php` пуст. Эталон 1.2 снят в `baseline/after/sync.txt` и совпадает с `before` по кодам, stdout, stderr, дампам и трассе операторов. Единственное допустимое расхождение — имя класса исключения при пустом `DB_DSN` (D4); оно отмечено в файле.
- [ ] 4.2 Дополнить `bin-commands.php` проверками синхронизации, которых в нём нет:
  - код 2 при блокировке, удерживаемой соединением теста;
  - код 2 у `--import` с устаревшим поколением;
  - `--invalidate` даёт код 0 и `checked_at IS NULL` только при совпадении поколения.
  - Проверка: `bin-commands.php` зелёный в `make test` и `make test-ci` и падает, если в команде заменить код 2 на 1 (проверено временной правкой, правка отменена).
- [ ] 4.3 Замерить время `--clock` после переноса: 20 прогретых запусков и первый запуск с удалённым `var/cache`. Применить решение D6.
  - Проверка: в `stand/clock-timing.txt` записаны медиана и максимум до и после. Худшее время после — не более 1 с, либо записано применённое решение D6 (прогрев или лёгкий скрипт) с повторным замером.
- [ ] 4.4 На изолированном каталоге с Битриксом выполнить внешние тесты `bitrix-import.sh`, `organizer-bitrix.sh`, `organizer-minute.sh`, `organizer-sync-timeout.sh` и `bitrix-snapshot-order.php` (`make bitrix-catalog-up`).
  - Проверка: журналы в `stand/`, все коды 0. В `bitrix-import.sh` последний запрос соединения после импорта — `commit`, и `sync.sh once` возвращает 2. Правка вместимости и снятие с публикации видны в API не позднее минуты (CMS-005). При остановленном `export` поколение сбрасывается, а доступ организатора закрывается не позднее минуты (ACL-001); интервалы и коды записаны.

## 5. Итоговая сверка

- [ ] 5.1 Извлечь SQL-фрагменты новых репозиториев, `EventProjection`, контроллеров и команды в `sql/after.txt` и сравнить с `sql/before.txt` скриптом `sql/compare.sh`.
  - Проверка: отсортированные наборы S1–S10 и S12–S15 совпадают побайтно, SHA-256 записан в `sql/result.txt`. Поиск из сценария «Поиск SQL и окружения в модуле» (delta spec) находит SQL только в `*Repository.php`, транзакции — только в `Transactions`, `getenv(` — только в `ContentConfig` и `BitrixConfig`.
- [ ] 5.2 Выполнить `make quality` и `make test`.
  - Проверка: оба зелёные; число тестов, OK и пропущенных по манифесту записано и сравнено с исходной ревизией. Ни один тест не удалён и не ослаблен.

## 6. Документы и точка остановки

- [ ] 6.1 Обновить точку остановки рефакторинга:
  - `apps/api/AGENTS.md`: Content переведён; описаны `ContentConfig`, общий `BitrixConfig` (для Organizer), репозитории и команда `eventhub:bitrix-sync`; в списке непереведённого остаётся только Organizer;
  - `docs/architecture/overview.md`;
  - комментарий `config/services.yaml`;
  - `docs/delivery/next-session.md`, если в нём есть пункт о рефакторинге;
  - новую команду описать после проверки 4.1.
  - Проверка: поиск `EventProjection`, `ImportStatusController`, `sync.php` и `EventController` в списках «не переведены» по `apps/api/AGENTS.md`, `docs/` и `config/services.yaml` пуст. `openspec validate refactor-api-content-module --strict` проходит.

## 7. Решения от 8 декабря 2026 года

- [ ] 7.1 Если `harden-db-connections` уже выполнен: проверить, что на соединения модуля действуют ограничения сеанса. Проверка: `SHOW statement_timeout`, `SHOW lock_timeout` и `application_name` в `pg_stat_activity` для HTTP-запроса и фонового процесса модуля совпадают с design `harden-db-connections`; длинные операции модуля (импорт, выгрузка участников) укладываются в ограничения на максимальном объёме.
