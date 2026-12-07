# Proposal

## Why

Модули Account, Registration и платежи уже получают зависимости через контейнер (archive `2026-12-07-refactor-api-*`). В их design был план «SQL переносится из контроллеров в классы модулей», но сделан только перевод на DI. SQL остался в HTTP-контроллерах: в 8 классах 32 вызова `prepare`. Ручной код `beginTransaction`/`commit`/`rollBack`/`SAVEPOINT` повторяется в 16 транзакциях 12 классов, причём откат защищён по-разному: в 10 из 16 нет проверки `inTransaction`. `getenv` читается вне классов конфигурации в 8 классах модуля Registration. Из-за этого правила мест и отмены труднее проверять. Ошибку в откате или границе транзакции легко внести при копировании. Модули Content и Organizer должны повторить единый образец в своих changes (`refactor-api-content-module`, `refactor-api-organizer-module`).

## What Changes

- SQL HTTP-контроллеров Account и Registration переносится в репозитории модулей. Границы транзакций и решения переходят в сервисы операций. Контроллер разбирает запрос и переводит результат сервиса в ответ. Текст SQL, блокировки, порядок операторов и границы транзакций не меняются.
- Общая обёртка транзакций `App\Infrastructure\Database\Transactions` заменяет ручной код во всех транзакциях модулей Account, Registration и Seats, включая сервисы платежей. Обёртка поддерживает именованные `SAVEPOINT` внутри активной транзакции и проверку «нужна транзакция вызывающего». Семантика вложенности сохраняется (design, D3).
- `getenv` в модулях Account, Registration и Seats читают только классы конфигурации: `AccountConfig`, `GatewayConfig` и новый `RegistrationConfig`. Значения по-прежнему читаются при обращении, умолчания не меняются.
- Архитектурный тест по коду закрепляет три правила. Эталон ответов API, сверка SQL до и после и трасса операторов PostgreSQL подтверждают, что поведение не изменилось.

### Инвентарь SQL в контроллерах

Подсчёт `->prepare(`/`->query(`/`->exec(` по `apps/api/src/Account`, `Registration`, `Seats` на `HEAD` 5fe5f62. Тексты интервалов в отмене, отказе от брони, допуске и кабинете к началу работ заменит параметрами `refactor-api-booking-rules`. Эталоном сверки служит ревизия после него.

| Файл | Запросы (кратко) | Цель |
| --- | --- | --- |
| `Account/SessionController.php` (9) | выход cookie: `DELETE account_sessions` по `refresh_hash` и по `session_refresh_history`; выход токена: `DELETE` по `access_hash`; вход: `SELECT accounts` по email; в транзакции: `SELECT password_hash … FOR UPDATE`, `INSERT account_sessions … RETURNING`, `UPDATE account_sessions` (ротация) `… RETURNING`, `DELETE` по истории при неудачной ротации, `INSERT session_refresh_history` | `AccountRepository`, `SessionRepository`; транзакция входа и обмена — сервис `AccountSessions` |
| `Account/AccountController.php` (6) | регистрация: `INSERT accounts … ON CONFLICT`; подтверждение: `UPDATE accounts`; запрос восстановления: `INSERT account_recovery … ON CONFLICT`; в транзакции сброса: `DELETE account_recovery … RETURNING`, `UPDATE accounts SET password_hash`, `DELETE account_sessions` | `AccountRepository`, `RecoveryRepository`, `SessionRepository`; транзакция сброса — сервис `PasswordRecovery` |
| `Account/AccountEventsController.php` (1) | собираемый запрос кабинета (CTE `active`, `rights`, `payments`, `held`; варианты списка и одного мероприятия) | `AccountEventsRepository` (сборка переносится целиком) |
| `Registration/RegistrationCancellationController.php` (7) | в транзакции: роль администратора `… FOR SHARE`; строка мероприятия `… FOR UPDATE`; запись участника (вариант участника и администратора); `DELETE seat_allocations`; `UPDATE registrations SET cancelled_at`; `DELETE registration_confirmations`; `INSERT registration_confirmations` (1–2 исполнения) | `CancellationRepository`; транзакция — сервис `RegistrationCancellation` |
| `Registration/HoldWithdrawalController.php` (5) | в транзакции: строка мероприятия с исходом `… FOR UPDATE`; бронь и попытка `… FOR UPDATE OF h`; `UPDATE paid_hold_requests` (отказ); `UPDATE paid_payment_attempts` (`revoked`); `DELETE seat_allocations`; плюс вызов `PaymentNotifications::applyCapturedWithdrawal` на том же соединении | `HoldWithdrawalRepository`; транзакция — сервис `HoldWithdrawal` |
| `Registration/GatewayWebhook.php` (2) | `INSERT gateway_notifications … ON CONFLICT DO NOTHING`; собираемое сравнение повтора JSONB | `GatewayNotificationRepository` (без новых зависимостей приёма) |
| `Registration/RegistrationController.php` (1) | условия допуска: формат, цена, причина, `paid_hold_open`, `free_registration_open` | `RegistrationTermsRepository` |
| `Registration/RegistrationStreamController.php` (1) | `SELECT stream_url` по токену трансляции | `StreamGrantRepository` |

В черновике названы четыре контроллера. Повторный подсчёт добавил ещё четыре класса маршрутов с SQL: `AccountEventsController`, `GatewayWebhook`, `RegistrationController` и `RegistrationStreamController`. В модуле Seats контроллеров нет: `EventController` (остаток) лежит вне модулей и переводится в `refactor-api-content-module`.

### Инвентарь транзакций (переводятся на обёртку)

| Класс | Транзакции | Особенности |
| --- | --- | --- |
| `SessionController` → `AccountSessions` | 1 | откат с ответом 401; фиксация с ответом 401 |
| `AccountController` → `PasswordRecovery` | 1 | откат с ответом 400; в `catch` откат без проверки `inTransaction` |
| `VerificationDelivery` | 1 | досрочная фиксация при пустой очереди |
| `RegistrationCancellationController` → `RegistrationCancellation` | 1 | три отката с ответом (403, 404, 409) |
| `HoldWithdrawalController` → `HoldWithdrawal` | 1 | четыре отката с ответом, две досрочные фиксации; внутри — `applyCapturedWithdrawal` |
| `RegistrationRateLimit` | 1 | откат без проверки |
| `FreeRegistration` | 1 | `SAVEPOINT allocation`; фиксация отказа, затем исключение |
| `PaidHold` | 4 | `reserve`: `SAVEPOINT allocation`, фиксация отказа, затем исключение; три транзакции с откатом без проверки |
| `PaymentNotifications` | 1 (+2 «нужна транзакция») | `applyStatus`: `SAVEPOINT confirmation`, откат к нему при 23505 и `seat_conflict` |
| `PaymentReconciliation` | 1 | откат без проверки; внутри `applyStatus` |
| `HistoricalPaymentReview` | 1 | `SET TRANSACTION … READ ONLY`/`SET LOCAL lock_timeout`; `SAVEPOINT historical_replay`, внутри `applyStatus` со своим `SAVEPOINT confirmation`; досрочная фиксация |
| `SeatInventory` | 2 (+2 «нужна транзакция») | `allocate`, `transition`: откат без проверки |

### Инвентарь `getenv` вне классов конфигурации

| Класс | Переменные | Цель |
| --- | --- | --- |
| `RegistrationController` | `CONTENT_SOURCE` (3 раза) | `RegistrationConfig::bitrixContent()` |
| `RegistrationFlags` | `REGISTRATION_EMPLOYEE_DOMAINS` | `RegistrationConfig` |
| `RegistrationFlagsCommand` | `UNLEASH_FEATURES_URL` (умолчание `http://unleash:4242/api/client/features`), `UNLEASH_CLIENT_TOKEN` | `RegistrationConfig` |
| `PaymentReviewCommand` | `PAYMENT_REVIEW_EMAIL`, `PAYMENT_REVIEW_STATE_DIR` (умолчание `/var/lib/eventhub/payment-review`), `SMTP_URL`, `MAIL_FROM` | `RegistrationConfig`; почта — `AccountConfig::smtpUrl()`/`mailFrom()` |
| `PaymentRefundsCommand`, `ConfirmationsCommand` | `SMTP_URL` | `AccountConfig::smtpUrl()` |
| `RegistrationMail` | `MAIL_FROM` | `AccountConfig::mailFrom()` |
| `ConfirmationDelivery` | `ACCOUNT_API_ORIGIN` | новый `AccountConfig::apiOrigin()` |

В черновике названы три класса. Повторный поиск нашёл ещё пять: `RegistrationFlags`, `PaymentRefundsCommand`, `ConfirmationsCommand`, `RegistrationMail` и `ConfirmationDelivery`.

### Не входит

- Модули Content и Organizer, `EventController`, скрипты `bin/sync.php`, `bin/staff-role.php`, `bin/bitrix-staff-link.php`, `bin/participant-exports.php`. Они переходят на образец в своих changes, которые зависят от этого.
- Разбиение SQL сервисов (`SeatInventory`, `FreeRegistration`, `PaidHold`, `PaymentNotifications`, `PaymentRefunds`, `PaymentReconciliation`, `HistoricalPaymentReview`, `CheckoutState`, `ConfirmationDelivery`, `VerificationDelivery`, `RegistrationRateLimit`, `RegistrationFlags`, `SessionGuard`, команд) на отдельные репозитории. Они уже являются классами модулей, а здесь меняется только код транзакций.
- `ProdMigrateCommand` и механизм миграций (`unify-db-migrations`), таймауты и `application_name` (`harden-db-connections`).
- Повтор транзакции при `40P01`/`40001`, Doctrine ORM/DBAL, изменение схемы, SQL, правил сроков (`refactor-api-booking-rules`), ответов API и переменных окружения.

## Capabilities

### New Capabilities

### Modified Capabilities
- `api-code-quality`: добавлены требования «тонкие контроллеры», «общая обёртка транзакций», «чтение окружения только в классах конфигурации» и «перенос SQL без изменения текста и порядка».

## Impact

- **Код:** `apps/api/src/Account/`, `apps/api/src/Registration/`, `apps/api/src/Seats/`, новый `apps/api/src/Infrastructure/Database/Transactions.php`, `apps/api/config/services.yaml` (ленивые сервисы контроллеров). Тесты: способ создания контроллеров и сервисов с новыми зависимостями (`payment-refund-boundary.php`, `payment-withdrawal-order.php`, `payment-uuid.php`, `registration-flags.php`, `audit-registration-flags.php`, `registration-snapshot-replacement.php`, `confirmation-delivery.php`, `event-change-mail.php`, `payment-refund.php`, `infra/prod/tests/rollback-047.php`) без изменения утверждений. Новые тесты обёртки и архитектурных правил.
- **Документы:** `apps/api/AGENTS.md`, `docs/architecture/overview.md`.
- **Требования:** TECH-001, API-001; сохранение поведения: NFR-001, REG-001, REG-003, REG-004, REG-005, PAY-002, PAY-003, PAY-004.
- **Зависит от:** `refactor-api-booking-rules`: правила сроков уже стали параметрами, эталон SQL снимается после него. Предшествует `refactor-api-content-module` и `refactor-api-organizer-module`.
- **Решения:** только технические, продуктовых нет (design, D1–D8).
- **Допущение:** единственное допустимое отличие — путь ошибки. Откат выполняется, только если транзакция ещё активна. Раньше в 10 местах неудачная фиксация могла заменить исходное исключение ошибкой «нет активной транзакции». Код ответа (500) и итог в БД не меняются (design, D3).
- **Открытые вопросы:** повтор при `40P01`/`40001` (design, Open Questions). Сейчас не вводится, записан критерий, когда его вводить.
