## Why

На экране оплаты B06 заказчик проверяет, за кого платит (`prototypes/paid-edition.js`). Подтверждённые места мероприятия не описывают состав конкретной неоплаченной брони.

## What Changes

Предоставить заказчику состав его брони при повторном открытии экрана. Дополняет личное чтение `complete-theme-b-account-api`.

## Capabilities

### Modified Capabilities
- `account-events`: состав собственной брони.

## Impact

REG-006, PAY-001, ACL-001. Только Symfony и OpenAPI; без изменения оплаты, писем и прав.
