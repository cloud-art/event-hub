# Proposal

## Why

Модуль Organizer — последний модуль API, который не переведён на контейнер сервисов. Он охватывает кабинет организатора: список и поиск участников, фоновую выгрузку CSV, журнал выдачи, служебный маршрут Битрикса и роли сотрудников. Соединение модуль получает в обход контейнера тремя путями:

- `OrganizerController` вызывает переходный статический фасад `VerifiedSession::handle`. Это последний вызов фасада; в `tests/organizer-invariants.php` для него есть заглушка.
- `BitrixOrganizerController` создаёт `new \PDO(getenv(...))` и сам читает `BITRIX_STATUS_TOKEN`.
- Скрипты `bin/participant-exports.php` (фоновый обработчик выгрузок, отдельный контейнер на стенде и в поставке), `bin/staff-role.php` и `bin/bitrix-staff-link.php` открывают PDO напрямую.

SQL модуля разбросан по контроллеру, классу `Participants` и скриптам. Транзакцию подготовки выгрузки код открывает вручную (`beginTransaction`/`SAVEPOINT`/`commit`). Это заключительная часть рефакторинга API (`complete-delivery-readiness`, D4). После неё в коде API не останется прямых подключений и переходного фасада.

Права здесь чувствительнее, чем в других модулях: ошибка во внедрении может открыть организатору чужой список участников (ACL-001). Правила доступа согласованы письменным ответом заказчика (п. 7: отзыв не позднее минуты, отказ при неподтверждённой свежести прав). Change их не меняет и переносит проверки дословно.

## What Changes

- **Удаление фасада.** Класс `App\Account\VerifiedSession` удаляется целиком. `OrganizerController` получает `SessionGuard` через конструктор. Заглушка фасада в `tests/organizer-invariants.php` заменяется заглушкой `SessionGuard`; утверждения теста не меняются. Упоминания фасада удаляются из докблоков `SessionGuard` и `AccountConfig`.
- **Внедрение зависимостей в оба контроллера.** `OrganizerController` получает `SessionGuard` и ленивые репозитории модуля. `BitrixOrganizerController` получает ленивый репозиторий и общий `App\Infrastructure\Bitrix\BitrixConfig` (его вводит `refactor-api-content-module`). OPTIONS, а также отказы до проверки сессии или токена по-прежнему не открывают соединение с БД.
- **Репозитории.** SQL модуля переносится в репозитории `App\Organizer` по образцу `refactor-api-thin-controllers`. Переносятся проверка свежей роли, назначенные мероприятия, страница и потоковое чтение участников, задания выгрузки, журнал, поиск организатора по пользователю Битрикса, роли и привязки сотрудников. Текст запросов, параметры, порядок вызовов и блокировки (`FOR UPDATE SKIP LOCKED`) не меняются. Инвентарь SQL до и после фиксируется в change.
- **Общая обёртка транзакций.** Подготовка выгрузки использует `App\Infrastructure\Database\Transactions` из `refactor-api-thin-controllers` (D3) вместо ручных `beginTransaction`/`SAVEPOINT`/`ROLLBACK TO SAVEPOINT`/`commit`/`rollBack`: внешний уровень — `Transactions::run`, точка `prepare_export` вокруг построения файла — `Transactions::nested`. Граница транзакции, имя точки сохранения и исход «ошибка файла → `failed` и коммит» сохраняются.
- **Конфигурация.** В модуле Organizer и его скриптах `getenv` не остаётся: `BITRIX_STATUS_TOKEN` читает общий `BitrixConfig`, параметры БД — только `ConnectionFactory`. Свой класс конфигурации Organizer не создаёт.
- **Команды Console.** Появляются команды `eventhub:participant-exports` (наследник `LoopCommand`, `--once`), `eventhub:staff-role` и `eventhub:bitrix-staff-link`. Аргументы, подсказки, сообщения и коды выхода прежние. Файлы `bin/*.php` остаются обёртками `BinScript::run`, поэтому compose-файлы, `infra/login/stand.sh`, проверки отзыва и `organizer-minute.sh` не меняются.
- **Документы.** `apps/api/AGENTS.md` и `docs/architecture/overview.md` фиксируют завершение рефакторинга API: прямых подключений и переходного фасада нет.

Не меняются:
- правила доступа организатора, сотрудника и администратора;
- свежесть прав 60 секунд;
- двойная проверка прав: после чтения страницы и до и после построения файла;
- коды и тела ответов, заголовки и имя файла;
- состав, формат и лимит CSV (15 000 строк, BOM, `;`, ДД.ММ в зоне мероприятия);
- действия журнала `participant_audit`;
- схема БД.

## Capabilities

### New Capabilities

### Modified Capabilities
- `api-code-quality`: обновлена формулировка требования о доступе к данным через сервисы (Organizer переведён). Добавлены требования об отсутствии прямых подключений и переходного фасада во всём API и о сохранении проверок доступа организатора при рефакторинге.

## Impact

- **Код:** `apps/api/src/Organizer/` (контроллеры, репозитории, подготовка выгрузки, команды); `apps/api/src/Account/VerifiedSession.php` (удаляется); докблоки `SessionGuard`, `AccountConfig`; `apps/api/config/services.yaml` (ленивые репозитории); `apps/api/bin/participant-exports.php`, `staff-role.php`, `bitrix-staff-link.php` (обёртки).
- **Тесты:** `organizer-invariants.php` (заглушка `SessionGuard` вместо фасада), `organizer.php` (новые классы вместо `Participants`), `bin-commands.php`, `organizer-bitrix.sh`, `organizer-minute.sh`, `organizer-sync-timeout.sh`. Предикаты утверждений не меняются.
- **Внешние вызывающие:** `compose.prod.yaml`, `compose.bitrix-catalog.yaml`, `Makefile`, `infra/login/stand.sh`, `infra/login/tests/*` продолжают вызывать старые пути `bin/*.php`.
- **Требования:** ACL-001, ORG-001, CMS-002 (назначения из Битрикса), CMS-005 (отзыв за минуту), EVT-002 (признак переполнения в кабинете), TECH-001, API-001, OPS-001 (граница поколения обработчика выгрузок).
- **Данные:** данные участников остаются в Symfony. Служебный маршрут Битрикса по-прежнему возвращает только идентификатор аккаунта.
- **Зависит от:**
  - `refactor-api-thin-controllers`: именование репозиториев `App\<Модуль>\<Предмет>Repository` и обёртка `Transactions` (`run`, `nested`), design D1, D3;
  - `refactor-api-content-module`: общий `BitrixConfig`; перевод Content, `EventController` и `bin/sync.php`, без которого требование «в API нет прямых подключений» невыполнимо; его версия требования «Доступ к данным через сервисы приложения», на которую опирается MODIFIED этого change. Content архивируется раньше;
  - опосредованно `unify-db-migrations`: он идёт раньше `refactor-api-content-module` (удаляет `EventProjection::migrate()`);
  - выполненный `refactor-api-account-module` (сервис `SessionGuard`).

## Решения и допущения

- **Решение (из исходного плана рефакторинга):** перенос без изменения проверок доступа; правила доступа не обсуждаются заново.
- **Решение (по design `refactor-api-thin-controllers`, D1 и D3):** репозитории `App\Organizer\<Предмет>Repository`; транзакции через `Transactions::run` и `Transactions::nested`. `run` при уже открытой транзакции точку сохранения не создаёт, поэтому вложенный уровень подготовки выгрузки явный и именованный.
- **Решение (по `refactor-api-content-module`):** `BITRIX_STATUS_TOKEN` читает общий `App\Infrastructure\Bitrix\BitrixConfig`; Organizer его внедряет.
- **Допущение:** фоновый обработчик выгрузок после перехода на `LoopCommand` ждёт недоступную БД с нарастающей паузой, а не падает с перезапуском контейнера. Так уже работают все переведённые обработчики (`refactor-api-service-foundation`). Данные, коды `--once` и граница поколения не меняются.

## Открытые вопросы

Продуктовых вопросов нет. Технические, до начала реализации:
- текст MODIFIED «Доступ к данным через сервисы приложения» — итоговый после content и organizer; при реализации сверяется с версией основной спецификации после архивации `refactor-api-content-module`;
- `getenv` вне классов конфигурации остаётся в других модулях: на 7 декабря 2026 года это `ConfirmationDelivery`, `ConfirmationsCommand`, `PaymentRefundsCommand`, `RegistrationFlags`, `RegistrationMail`. Proposal `refactor-api-thin-controllers` их не перечисляет. Change требует отсутствия `getenv` вне конфигурации только в Organizer; полноту для всего API нужно решить в `refactor-api-thin-controllers`;
- если `harden-db-connections` введёт `statement_timeout` для фоновых процессов, учесть длительность транзакции подготовки выгрузки на 15 000 строк. Это решается в том change, а не здесь.
