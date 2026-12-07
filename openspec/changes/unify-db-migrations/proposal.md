# Proposal

## Why

Схема PostgreSQL обновляется двумя разными способами.

- Стенд и тесты: `EventProjection::migrate()` при каждом вызове выполняет все файлы `apps/api/migrations/*.sql` (сейчас 49) подряд в одной транзакции (или под `SAVEPOINT`, если транзакция уже открыта) и журнала не ведёт. Так работают `init` в `compose.bitrix-catalog.yaml` (`make demo`, `infra/login/stand.sh`), `eventhub:prepare` (`make up`), тестовые Compose-файлы `infra/test/compose.web.yaml` и `infra/test/account-browser.compose.yaml`, подготовка БД раннером тестов (`prepare: migrate`), около 40 тестов API и `infra/load32/seed.php`. Это работает, только пока каждый файл можно безопасно выполнить повторно. Первая миграция, которую нельзя повторить (`INSERT` без условия, `DROP COLUMN`, перенос данных), сломает или испортит перезапуск стенда, и заметят это только на томе с данными.
- Production: `eventhub:prod-migrate` (`bin/prod-migrate.php`, сервис `init` в `compose.prod.yaml`) ведёт журнал `applied_migrations(name, digest)` с SHA-256, работает под `pg_advisory_xact_lock` и в одной транзакции, а таймауты получает через `PGOPTIONS`. На этот журнал опираются проверка выпуска (`infra/prod/release_preflight.py`), `rollback-047`, `backup-restore` и тесты двойников.

Из-за двух механизмов стенд проверяет не тот путь миграций, что production. Изменение уже применённого файла на стенде молча применяется заново, а в production отклоняется. Перезапуск стенда (OPS-005, задача восстановления в [complete-delivery-readiness](../complete-delivery-readiness/specs/local-environment/spec.md)) держится на неявном соглашении об идемпотентности.

## What Changes

- Один механизм миграций с журналом `applied_migrations` для стенда, локального каталога, тестов и production: применяются только файлы, которых нет в журнале. Изменённый уже применённый файл приводит к отказу. Параллельный запуск блокируется рекомендательной блокировкой, всё применение идёт в одной транзакции. Сейчас так работает `eventhub:prod-migrate`, его формат журнала и контракт с проверкой выпуска сохраняются.
- Новая команда `eventhub:migrate` для стенда и локальных запусков. `eventhub:prod-migrate` и `bin/prod-migrate.php` остаются и вызывают тот же механизм: имена, коды выхода и исключение `PDOException` с SQLSTATE 55P03 сохраняются, на них ссылаются проверка выпуска и протоколы.
- Безопасный переход БД без журнала (существующие тома стенда `eventhub-login-bx-catalog_postgres` и др., том локального каталога, пустая БД). Набор файлов, существующих на момент реализации, фиксируется как базовый (baseline). Если журнала нет, базовые файлы выполняются повторно, как стенд делает сейчас при каждом старте, и записываются в журнал в той же транзакции. Дальше работает обычный журнал. Повторяемыми обязаны оставаться только файлы базового набора, новые файлы выполняются один раз.
- `EventProjection::migrate()` удаляется. `init` стенда, `eventhub:prepare`, тестовые Compose-файлы, раннер тестов, тесты и `infra/load32/seed.php` переходят на общий механизм. Тесты, которые проверяют повторное применение конкретных файлов (`payment-constraints.php`, `registration-owner-migration.php`), выполняют эти файлы явно через тестовый помощник, без журнала.
- Удаление `migrate()` разделяется с [refactor-api-content-module](../refactor-api-content-module/proposal.md): этот change выполняется раньше и сам заменяет вызовы `new EventProjection()` без соединения в compose-файлах (подробно в design, D6).

Вне объёма: таймауты, `application_name` и обработка ошибок подключений. Это [harden-db-connections](../harden-db-connections/proposal.md); здесь используются только уже действующие `ConnectionFactory` и `PGOPTIONS`. Также вне объёма откатные (down) миграции, Doctrine Migrations и изменение SQL существующих миграций.

## Capabilities

### New Capabilities
- `database-access`: применение миграций схемы. Capability общая с `harden-db-connections`: тот change добавляет в неё требования о подключениях и таймаутах, этот — только о миграциях.

### Modified Capabilities
- `local-environment`: «Проверка готовности и повторный запуск» дополняется сценарием повторного запуска на томе прежней ревизии.

## Impact

- **Код:** `apps/api/src/Content/EventProjection.php` (удаление `migrate()`), новый сервис миграций и команда `eventhub:migrate` в `apps/api/src/Infrastructure/`, `ProdMigrateCommand`, `PrepareCommand`, `tests/phpunit/ScriptTest.php` (`prepare: migrate`), тесты API с вызовом `migrate()`, `infra/load32/seed.php`.
- **Окружение:** `compose.bitrix-catalog.yaml` (`init`), `infra/test/compose.web.yaml`, `infra/test/account-browser.compose.yaml`. `compose.prod.yaml` не меняется.
- **Документы:** `apps/api/AGENTS.md`, `docs/architecture/overview.md`, `docs/operations/tests.md` (если меняются помощники).
- **Требования:** OPS-005 (перезапуск и чистый запуск без ручной настройки), OPS-004 (понятная причина отказа миграции), OPS-001 (контракт миграций выпуска не меняется), TECH-001 (PostgreSQL, Symfony).
- **Зависит от:** `refactor-api-service-foundation` (выполнен: `ConnectionFactory`, Console). Должен идти раньше `refactor-api-content-module` (D6).
- **Решения:** журнал везде; базовый набор с повторным выполнением при переходе; отказ при изменённом файле везде, в том числе на стенде.
- **Допущения и вопросы к Кириллу** (design, Open Questions): строгий отказ при изменённом файле на стенде, порядок относительно `refactor-api-content-module`, граница базового набора. Продуктовых вопросов нет.
