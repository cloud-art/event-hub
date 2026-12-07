# Proposal

## Why

В API нет контейнера сервисов приложения: `Kernel` подключает только `FrameworkBundle`, `services.yaml` нет. Контроллеры и 16 консольных скриптов сами создают `new PDO(getenv(...))` — 10 мест в `src` и 14 в `bin`. Без общей основы модульный рефакторинг ([complete-delivery-readiness, D4](../../complete-delivery-readiness/design.md)) пришлось бы начинать в каждом модуле заново, а конфигурация подключения осталась бы размазанной по коду.

Это первая из шести частей рефакторинга. Кирилл 7 декабря 2026 года включил рефакторинг Symfony в объём сдачи и попросил разбить его на отдельные технические changes.

## What Changes

- Добавить `config/services.yaml` с автосвязыванием и автоконфигурацией `App\`. Контроллеры становятся сервисами.
- Ввести один сервис соединения PostgreSQL. Он ленивый и читает конфигурацию в момент подключения, сохраняя прежние переменные `DB_DSN`, `DB_USER`, `DB_PASSWORD` и `PGOPTIONS`.
- Добавить `symfony/console` 8.1 и точку входа `bin/console`. Перенести на команды служебные сценарии без бизнес-логики модулей: `prepare.php`, `check.php`, `prod-migrate.php`. Старые файлы остаются обёртками.
- Ввести общий базовый класс фонового процесса с прежним циклом, `workerBoundary()` и ожиданием БД, но без переноса самих обработчиков. Их переносят changes модулей.
- Обновить `apps/api/AGENTS.md`: порядок добавления сервиса и команды.

## Capabilities

### New Capabilities

### Modified Capabilities

Нет: внешнее поведение API, команд и фоновых процессов не меняется (`skip_specs: true`).

## Impact

- **Код:** `apps/api/config/`, `apps/api/src/Kernel.php`, новый `apps/api/src/Infrastructure/`, `apps/api/bin/console`, `composer.json` и `composer.lock`.
- **Требования:** TECH-001, API-001, OPS-001 (граница поколения фоновых процессов при выпуске сохраняется), OPS-004.
- **Зависит от:** [complete-delivery-readiness, группа 2](../../complete-delivery-readiness/tasks.md) — единая команда тестов должна работать до начала.
- **Открывает:** `refactor-api-content-module`, `refactor-api-account-module`, `refactor-api-organizer-module`, `refactor-api-registration-module`, `refactor-api-payments-module`.
- **Открытых продуктовых вопросов нет.**
