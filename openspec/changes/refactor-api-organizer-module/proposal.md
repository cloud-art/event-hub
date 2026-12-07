# Proposal

## Why

Модуль организатора (список участников, фоновая выгрузка CSV, журнал выгрузок, назначения и роли сотрудников) получает соединение тремя путями: через `VerifiedSession::handle` в `OrganizerController`, через `new \PDO` в `BitrixOrganizerController` и в трёх консольных скриптах (`participant-exports.php`, `staff-role.php`, `bitrix-staff-link.php`). Это четвёртая часть рефакторинга. Права здесь чувствительнее, чем в контенте и аккаунтах, но деньги и места модуль не меняет.

## What Changes

- `OrganizerController` получает `VerifiedSession` и `Participants` через конструктор. `BitrixOrganizerController` получает соединение и `BITRIX_STATUS_TOKEN` через контейнер.
- SQL списка, поиска, выгрузки, журнала и проверки свежести прав (`checked_at > clock_timestamp() - 60 seconds`) не меняется.
- `bin/participant-exports.php` переходит на `LoopCommand`. `staff-role.php` и `bitrix-staff-link.php` становятся командами с прежними аргументами, сообщениями и кодами выхода.

## Capabilities

### New Capabilities

### Modified Capabilities

Нет: права, состав и формат CSV и ответы служебного API не меняются (`skip_specs: true`).

## Impact

- **Код:** `apps/api/src/Organizer/`, `apps/api/bin/participant-exports.php`, `staff-role.php`, `bitrix-staff-link.php`; тесты `organizer.php`, `organizer-invariants.php`, `organizer-bitrix.sh`, `organizer-minute.sh`, `organizer-sync-timeout.sh`.
- **Внешние вызывающие:** `infra/login/`, где команды ролей вызываются по старым путям, продолжают работать.
- **Требования:** ACL-001, ORG-001, EVT-002 (признак переполнения), CMS-002.
- **Зависит от:** `refactor-api-account-module` (сервис `VerifiedSession`).
- **Открытых продуктовых вопросов нет.**
