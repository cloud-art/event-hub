# Proposal

## Why

Модуль контента (импорт из Битрикса, проекция и публичный каталог) открывает соединения в обход конфигурации: `EventProjection` по умолчанию создаёт `new \PDO`, `EventController::availability`, `ImportStatusController` и `bin/sync.php` — тоже. Это вторая часть рефакторинга. Модуль идёт первым как наименее рискованный: он не меняет места, записи и деньги, но на нём проверяется подход для остальных модулей.

## What Changes

- `EventProjection`, `EventBatch`, `LocalEventSource`, `EventController` и `ImportStatusController` получают соединение и конфигурацию источника через контейнер. Конструктор `EventProjection` больше не создаёт подключение сам.
- SQL проекции и импорта переносится без изменения текста запросов, транзакций, `SAVEPOINT` и advisory-блокировки `eventhub.bitrix.sync`.
- `bin/sync.php` и `bin/sync-loop.php` становятся командами Console с прежними режимами (`--clock`, `--import`, `--invalidate`, `once`) и прежними кодами выхода, от которых зависит `bin/sync.sh`.
- Тесты модуля, которые полагались на подключение по умолчанию в `new EventProjection()`, передают соединение явно.

## Capabilities

### New Capabilities

### Modified Capabilities

Нет: поведение каталога, карточки, остатка и импорта не меняется (`skip_specs: true`).

## Impact

- **Код:** `apps/api/src/Content/`, `apps/api/src/EventController.php`, `apps/api/bin/sync*.php` и тесты модуля.
- **Требования:** CAT-001–003, EVT-001, EVT-002 (чтение остатка), CMS-004, CMS-005.
- **Зависит от:** `refactor-api-service-foundation`.
- **Открытых продуктовых вопросов нет.**
