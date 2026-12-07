# Proposal

## Why

Модуль аккаунтов (создание и подтверждение аккаунта, восстановление доступа, сессии cookie и токенов, кабинет) открывает соединения в трёх местах: `AccountController`, `SessionController` и `VerifiedSession`. Кроме того, `bin/account-mail.php` создаёт своё. `VerifiedSession::handle` — статическая точка аутентификации для всех защищённых маршрутов, из-за чего соединение и проверка сессии не настраиваются и не подменяются в тестах. Это третья часть рефакторинга.

## What Changes

- `VerifiedSession` становится сервисом с методом `handle(...)` той же сигнатуры, получающим соединение из контейнера. Статический `VerifiedSession::handle` временно остаётся фасадом для модулей, которые ещё не перенесены, и удаляется в `refactor-api-payments-module`.
- `AccountController`, `SessionController`, `AccountEventsController`, `VerificationDelivery` и `AccountOrigin` получают зависимости и конфигурацию источников (`ACCOUNT_*`) через контейнер. SQL, сроки сессий (15 минут доступа, сутки обновления) и хеширование не меняются.
- `bin/account-mail.php` переходит на `LoopCommand`.

## Capabilities

### New Capabilities

### Modified Capabilities

Нет: контракты аккаунтов, сессий и кабинета не меняются (`skip_specs: true`).

## Impact

- **Код:** `apps/api/src/Account/`, `apps/api/bin/account-mail.php`, тесты `accounts.php`, `sessions.php`, `account-events.php`, `payment-refund-boundary.php` и `payment-withdrawal-order.php` (в части `AccountEventsController`).
- **Требования:** REG-005, API-001, OPS-002 (допуск сотрудника определяется по аккаунту), NFR-002.
- **Зависит от:** `refactor-api-service-foundation`. От content-change не зависит.
- **Открытых продуктовых вопросов нет.**
