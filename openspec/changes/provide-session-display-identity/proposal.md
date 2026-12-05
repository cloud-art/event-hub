## Why

Шапка темы B (`prototypes/edition-header.js`) показывает собственный email и имя. `GetSessionNavigation` возвращает только признак служебного доступа.

## What Changes

Дополнить существующее чтение сессии данными владельца для меню аккаунта.

## Capabilities

### Modified Capabilities
- `web-navigation`: представление текущего аккаунта.

## Impact

ACL-001, UI-004. Чтение Symfony и OpenAPI; без изменения прав и операции выхода.
