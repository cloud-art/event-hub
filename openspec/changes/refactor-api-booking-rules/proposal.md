# Proposal

## Why

Сроки и лимит записи заданы литералами в SQL и PHP нескольких классов API, в двух SQL-объектах миграций и в интерфейсе. Одно и то же правило повторяется в разных местах до пяти раз; отдельные места записаны через обратное сравнение (`<` вместо `>=`). На защите (DEL-004) изменение правила, например границы отмены, сейчас требует найти и согласованно поправить все копии; пропуск одной незаметно расходит кабинет, отмену и обработку оплаты.

Инвентарь снят `grep` по `apps/api/src`, `apps/api/bin`, `apps/api/migrations` и `apps/web` 7 декабря 2026 года на ревизии `5fe5f62` (номера строк — на ней). В `apps/api/bin` литералов правил нет.

### Граница отмены — 30 минут до начала, включительно (REG-004, ACL-001, REG-005)

| Место | Строка | Выражение | Время |
| --- | --- | --- | --- |
| `src/Registration/RegistrationCancellationController.php` | 48 | `startsAt >= to_timestamp(?) + interval '30 minutes' AS timely` | `REQUEST_TIME_FLOAT` |
| `src/Registration/HoldWithdrawalController.php` | 32 | `startsAt >= to_timestamp(?) + interval '30 minutes'` → `cancel_no_refund` | `REQUEST_TIME_FLOAT` |
| `src/Registration/PaymentNotifications.php` | 185 | `withdrawal_event_start >= withdrawal_requested_at + interval '30 minutes' AS may_cancel` | сохранённые моменты |
| `src/Account/AccountEventsController.php` | 90 | `CASE WHEN startsAt >= statement_timestamp()+interval '30 minutes' THEN rights.own_id END` | `statement_timestamp()` |
| `src/Account/AccountEventsController.php` | 91 | `startsAt >= statement_timestamp()+interval '30 minutes' AS timely` | `statement_timestamp()` |

### Полный возврат — при отмене за 24 часа и раньше, включительно (PAY-004, REG-005)

| Место | Строка | Выражение | Время |
| --- | --- | --- | --- |
| `src/Registration/HoldWithdrawalController.php` | 31 | `startsAt >= to_timestamp(?) + interval '24 hours'` → `cancel_full_refund` | `REQUEST_TIME_FLOAT` |
| `src/Registration/PaymentNotifications.php` | 186 | `withdrawal_event_start >= withdrawal_requested_at + interval '24 hours' AS may_refund` | сохранённые моменты |
| `src/Account/AccountEventsController.php` | 50 | `cancellation_event_start < cancelled_at + interval '24 hours'` → `no_refund` (обратное сравнение) | сохранённые моменты |
| `src/Registration/HistoricalPaymentReview.php` | 225 | PHP: `cancellation_start < cancelled_at->modify('+24 hours')` → `outside_refund_window` (обратное сравнение) | сохранённые моменты |
| `migrations/024_registration_refunds.sql` | 23 | триггер `registration_refund`: `WHEN (... NEW.cancellation_event_start >= NEW.cancelled_at + interval '24 hours')` | сохранённые моменты |

### Срок брони — 15 минут (PAY-003)

| Место | Строка | Выражение |
| --- | --- | --- |
| `src/Registration/PaidHold.php` | 127 | `statement_timestamp() + interval '15 minutes' AS expires_at` |
| `src/Seats/SeatInventory.php` | 141 | запасной срок `SELECT statement_timestamp() + interval '15 minutes'` (через `query()`), если `expiresAt` не передан (`allocate()` с `hold=true`) |
| `migrations/014_paid_holds.sql` | 16 | CHECK `expires_at = reserved_at + interval '15 minutes'`; на любой БД заменяется ограничением из 023 |
| `migrations/023_rescheduled_holds.sql` | 13 | CHECK `paid_hold_deadline`: `expires_at = least(reserved_at + interval '15 minutes', rescheduled_start)` |

### Закрытие платной записи — за 15 минут до начала (REG-006, PAY-003; пакет согласования 2, п. 2 и п. 1)

Это отдельное правило: значение совпадает со сроком брони, но меняться они могут независимо.

| Место | Строка | Выражение |
| --- | --- | --- |
| `src/Registration/RegistrationController.php` | 44–45 | причина `closed`: `startsAt <= statement_timestamp() + CASE WHEN price > 0 THEN interval '15 minutes' ELSE interval '0' END` |
| `migrations/014_paid_holds.sql` | 23 | функция `paid_hold_open(published, content, at_time)`: `at_time + interval '15 minutes' < startsAt`; вызывают `RegistrationController.php:48` и `PaidHold.php:124` |

### Лимит группы — 10 участников на заказчика и мероприятие (REG-002)

| Место | Строка | Выражение |
| --- | --- | --- |
| `src/Registration/RegistrationParticipants.php` | 9 | `count($rows) > 10` → 422 `invalid_participants` |
| `src/Seats/SeatInventory.php` | 59 | `count($participants) > 10` → `InvalidArgumentException` |
| `src/Seats/SeatInventory.php` | 128 | `count(*) + count($keys) > 10` → `group_limit` |
| `docs/architecture/account-api.yaml` | 242 | контракт: `participants.maxItems: 10` (источник генерации клиента `apps/web/lib/generated`) |
| `apps/web/features/registration/ui/registration.tsx` | 321, 411 | `rows.length >= 10` блокирует добавление участника |
| `apps/web/features/registration/ui/registration-copy.ts` | 33, 73 | текст «не более 10 участников» / «up to 10 people» |
| `apps/web/features/account-events/model/personal-state.ts` | 20 | схема ответа кабинета `startPayment.participants.max(10)` |

Интерфейс не дублирует сроки: кабинет и форма получают от API готовые `timely`, `canWithdraw`, `requiredPaidOutcome`, `no_refund`.

### Не правила записи (вне объёма)

`SessionController.php:101,106` (15 минут — срок токена доступа), `migrations/008_sessions.sql:5` (24 часа — сессия), `RegistrationRateLimit.php:20,22` (60 секунд), свежесть ролей 60 секунд (`RegistrationCancellationController.php:41`, `OrganizerController.php:21`, `Participants.php:26`), паузы повторов `1 minute`/`15 seconds` очередей писем, сверки и возвратов, `AccountController.php:37,93` (60 минут — ссылка подтверждения), `Participants.php:107–108` (15 000 строк выгрузки), закрытие бесплатной записи в момент начала (`interval '0'` и `free_registration_open` в `003_registration_terms.sql` — выражено самим сравнением, а не величиной).

## What Changes

- Класс `App\Registration\BookingRules` с константами пяти правил (секунды и число участников) и ссылками на требования. Значения не меняются и не настраиваются окружением.
- Все места API из инвентаря используют константы. SQL получает значения параметрами (`make_interval(secs => ?::integer)`); сравнения (`>=`, `<`, `<=`), источник времени (`to_timestamp(REQUEST_TIME_FLOAT)`, `statement_timestamp()`, сохранённые моменты), блокировки и транзакции не меняются. `HistoricalPaymentReview` прибавляет секунды из константы.
- Новая миграция `050_booking_rule_parameters.sql`: функция `paid_hold_open(published, content, at_time, close_before interval)`; PHP передаёт границу закрытия платной записи. Прежняя трёхаргументная функция остаётся для процессов предыдущего поколения при выпуске без перерыва (OPS-001).
- CHECK `paid_hold_deadline` и триггер `registration_refund` остаются защитой на уровне схемы: их нельзя параметризовать из PHP. Тест согласованности проверяет их поведением на границе против констант; изменение срока брони или границы возврата требует новой миграции (design, D4).
- Тест закреплённых значений (сверка констант с согласованными значениями и источниками) и граничный тест каждого правила: ровно на границе, на секунду раньше и позже, для лимита — 10 и 11 участников.
- Эталон ответов API до и после, сверка SQL до и после с допуском только замены литерала параметром.
- Порядок изменения каждого правила — в `apps/api/AGENTS.md`.

## Capabilities

### New Capabilities

### Modified Capabilities
- `api-code-quality`: требование о задании правил сроков и лимита записи в одном месте и о граничных тестах.

## Impact

- **Код:** `apps/api/src/Registration/` (`BookingRules` — новый; `RegistrationCancellationController`, `HoldWithdrawalController`, `PaymentNotifications`, `HistoricalPaymentReview`, `PaidHold`, `RegistrationController`, `RegistrationParticipants`), `apps/api/src/Seats/SeatInventory.php`, `apps/api/src/Account/AccountEventsController.php`, `apps/api/migrations/050_booking_rule_parameters.sql`, тесты и `tests/manifest.yaml`, `apps/api/AGENTS.md`.
- **Не меняются:** `apps/web`, `docs/architecture/account-api.yaml`, применённые миграции 001–049 (журнал SHA-256 `eventhub:prod-migrate` запрещает их правку).
- **Требования:** REG-002, REG-004, REG-005, REG-006, PAY-003, PAY-004, ACL-001 (административная отмена), DEL-004, TECH-001.
- **Зависит от:** `refactor-api-payments-module` (архивирован). Идёт перед `refactor-api-thin-controllers`: тот переносит в репозитории уже параметризованный SQL. С `unify-db-migrations` связан новой миграцией: она повторяемая (`CREATE OR REPLACE`), как требует текущий запуск стенда.

### Решения и допущения

- Решение: значения правил — константы PHP, не параметры контейнера и не переменные окружения. Значения денег и отмены требуют письменного согласования (`docs/product/approval-workflow.md`); настройка оператором без решения заказчика не вводится.
- Решение: интерфейс и контракт OpenAPI в этом change не меняются. Лимит группы в `apps/web` остаётся дублем (нарушение правила `apps/web/AGENTS.md` «не дублировать серверные правила» сохраняется до отдельного change, см. вопрос 1).
- Допущение: закрытие бесплатной записи в момент начала — свойство сравнения, а не величина; в класс правил не входит.

### Открытые вопросы

1. Отдавать ли лимит группы (и остаток квоты заказчика) в ответе `registration-access`, чтобы интерфейс не дублировал `10`? Это изменение контракта API для сайта и мобильного клиента — отдельный change со своей delta spec.
2. Срок брони и граница возврата защищены CHECK и триггером в БД. Принять, что их изменение — константа плюс новая миграция (рекомендация этого change), или в отдельном change хранить срок брони в строке брони и переносить решение о возврате в PHP? Второе меняет схему и денежный путь — нужно согласование.
3. Существующие тесты (`account-events.php`, `admin-cancellation.php`, `payment-refund.php`, `free-registration.php`, `paid-checkout.php`, `payment-withdrawal-order.php` и др.) задают границы литералами. В этом change они не меняются — это независимая проверка, что поведение не изменилось. Переводить ли их на константы позже?
