## Why

В B09 (`prototypes/organizer-edition.js`) показано число видимых и всех найденных участников. `hasMore` не сообщает размер выдачи.

## What Changes

Добавить общее число строк текущей выборки в ответ служебного списка. Это не число занятых мест из `provide-staff-roster-summary`.

## Capabilities

### Modified Capabilities
- `organizer-access`: количество найденных записей.

## Impact

ORG-001, ACL-001. Только чтение Symfony и OpenAPI; выгрузка и права не меняются.
