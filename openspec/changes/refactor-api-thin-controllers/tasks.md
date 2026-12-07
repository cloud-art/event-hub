# Tasks

Предусловие: `refactor-api-booking-rules` реализован и проверен, `make test` зелёный. Ревизия после него — эталон (`<base>`) для сверки SQL, трассы и ответов. Порядок шагов и точка остановки — design, D7. Задачу отмечать выполненной только после её проверок. Если проверка не выполнялась, это записывается явно.

## 0. Эталон

- [ ] 0.1 Подготовить `sql/compare.sh` и `sql/sql-fragments.php` по образцу `archive/2026-12-07-refactor-api-payments-module/sql/`. Охват: все файлы `src/Account`, `src/Registration`, `src/Seats` и новый `src/Infrastructure/Database/Transactions.php`. Пары «контроллер → репозиторий/сервис» из proposal. Явный список допустимых отличий: только литералы `SAVEPOINT`/`ROLLBACK TO SAVEPOINT` для `allocation`, `confirmation`, `historical_replay`. Проверка: прогон `<base>` против самого себя даёт совпадение наборов и SHA-256 в `sql/result.txt`. Искусственно изменённый пробел в литерале копии обнаруживается.
- [ ] 0.2 Подготовить трассу операторов: стенд эталона с PostgreSQL `-c log_statement=all -c log_line_prefix='%m %p '` и скрипт извлечения последовательности операторов по каждому запросу. Имена `pdo_stmt_*` заменяются меткой, параметры отбрасываются. Проверка: два прогона `<base>` дают одинаковые трассы (`trace/before`), включая `BEGIN`/`COMMIT`/`ROLLBACK`/`SAVEPOINT`.
- [ ] 0.3 Снять эталон ответов `baseline/before` на `<base>` по образцу payments-change (`baseline/run.sh`, `capture.sh`; коды, заголовки, тела, выборки БД, письма Mailpit, итоги двойника; UUID заменены метками; сбои двойника детерминированные с долями 0 или 1). В эталон входят:
  - Account: регистрация 202 и ошибки 400, подтверждение 204/400, вход 200/204/400/401, обмен (в том числе повтор старого токена), выход 204/401, запрос и сброс пароля 202/204/400/403/415/503, кабинет со списком и одним мероприятием;
  - Registration: допуск GET (в том числе без `CONTENT_SOURCE=bitrix` — 403), бесплатная запись, отмена участником и администратором (204, 403, 404, 409 `cancellation_closed`), трансляция (GET страницы, POST верный и неверный токен);
  - платежи: checkout, отказ от брони (все коды), уведомление (204, повтор, изменённый повтор 409, подпись 403, без секрета 503);
  - OPTIONS и отказы до проверки сессии при остановленной БД.

  Проверка: повторный прогон `<base>` совпадает с `before` побайтно (`diff -r` пуст, кроме журналов прогона).

## 1. Обёртка транзакций

- [ ] 1.1 Добавить `App\Infrastructure\Database\Transactions` и `RolledBack` по design, D3: `run`, `rollbackWith`, `nested`, `requireActive`, `savepoint`, `rollbackToSavepoint`, проверка имени `^[a-z_]+$`. Тест `tests/transactions.php` (запись в `tests/manifest.yaml`, `env: [db]`, `ci: true`, требования TECH-001, NFR-001) проверяет:
  - фиксацию;
  - `rollbackWith` (ROLLBACK, значение возвращено);
  - откат при исключении (передаётся то же исключение, соединение вне транзакции);
  - ошибку `commit` (исходное исключение не подменено);
  - `run` при активной транзакции — прежний `PDOException`, без операторов;
  - `requireActive` с переданным текстом;
  - `savepoint`/`rollbackToSavepoint`;
  - `nested`: откат своего уровня при исключении и при `RolledBack`, внешний уровень фиксируется, два уровня вложенности, ошибка без активной транзакции.

  Проверка: тест зелёный в `make test`. Трасса теста (журнал PostgreSQL) содержит ожидаемые операторы. Код модулей не изменён (`git diff --stat src/Account src/Registration src/Seats` пуст).

## 2. Конфигурация

- [ ] 2.1 Добавить `RegistrationConfig` и `AccountConfig::apiOrigin()` (design, D5). Заменить `getenv` в `RegistrationController` (`CONTENT_SOURCE` ×3), `RegistrationFlags` (`REGISTRATION_EMPLOYEE_DOMAINS`), `RegistrationFlagsCommand` (`UNLEASH_*`), `PaymentReviewCommand` (`PAYMENT_REVIEW_*`, `SMTP_URL`, `MAIL_FROM`), `PaymentRefundsCommand` и `ConfirmationsCommand` (`SMTP_URL`), `RegistrationMail` (`MAIL_FROM`), `ConfirmationDelivery` (`ACCOUNT_API_ORIGIN`). Тесты, создающие эти классы через `new`, передают конфигурацию, а утверждения не меняются. `infra/prod/tests/rollback-047.php` передаёт новые аргументы только при их наличии в конструкторе. Проверка: `grep -rn "getenv(\|\$_ENV\|\$_SERVER\[" src/Account src/Registration src/Seats` находит только `AccountConfig.php`, `GatewayConfig.php`, `RegistrationConfig.php`. Зелёные тесты: `registration-flags.php`, `audit-registration-flags.php`, `registration-snapshot-replacement.php`, `registration-api.php`, `registration-terms.php`, `confirmation-delivery.php`, `event-change-mail.php`, `refund-mail-worker.php`, `payment-review-reasons.php`, `bin-commands.php`. `putenv` после сборки контейнера действует (тест или проверка в `registration-api.php`). Умолчания совпадают с прежними. Сверка SQL совпадает.

## 3. Account

- [ ] 3.1 `AccountController`: `AccountRepository` (регистрация, подтверждение) и `RecoveryRepository` (запрос), сервис `PasswordRecovery` (сброс в `Transactions::run`, откат с исходом «неверный токен»). Сервисы ленивые в `services.yaml`. Проверка: `accounts.php`, `sessions.php` зелёные. Эталон Account (регистрация, подтверждение, восстановление) совпадает, трассы сброса пароля совпадают (`ROLLBACK` при неверном токене). Сверка SQL пары `AccountController → AccountRepository/RecoveryRepository/SessionRepository` совпадает.
- [ ] 3.2 `SessionController`: `SessionRepository`, сервис `AccountSessions` (вход и обмен в одной транзакции, порядок «`SELECT … FOR UPDATE` → `INSERT`/`UPDATE … RETURNING` → история»; откат при смене пароля, фиксация при неудачном обмене). Проверка: `sessions.php`, `accounts.php` зелёные. Эталон входа, обмена, повтора старого токена и выхода совпадает, трассы совпадают. Параллельный обмен одного токена (существующий сценарий в `sessions.php`) даёт ровно одну новую пару.
- [ ] 3.3 `AccountEventsController`: `AccountEventsRepository` с переносом сборки запроса целиком. Тесты `payment-refund-boundary.php` и `payment-withdrawal-order.php` получают контроллер через `appService()`. Проверка: `account-events.php`, `payment-refund-boundary.php`, `payment-withdrawal-order.php` зелёные без изменения утверждений. Эталон кабинета (`me-events-*`) совпадает. Трасса показывает тот же собранный текст для списка и для одного мероприятия.
- [ ] 3.4 `VerificationDelivery` на `Transactions::run` (досрочный результат при пустой очереди). Проверка: `accounts.php` зелёный. Письма подтверждения и восстановления в эталоне совпадают, трасса шага обработчика `eventhub:account-mail` совпадает.

## 4. Registration без денег

- [ ] 4.1 `RegistrationStreamController` → `StreamGrantRepository` (ленивый); `RegistrationController` → `RegistrationTermsRepository` (ленивый). Проверка: `registration-api.php`, `registration-terms.php`, `confirmation-delivery.php` зелёные. Эталон трансляции и допуска совпадает. GET страницы трансляции и OPTIONS при остановленной БД отвечают как раньше.
- [ ] 4.2 `RegistrationCancellationController` → `CancellationRepository` и сервис `RegistrationCancellation`: исходы `forbidden`, `not_found`, `cancellation_closed` через `rollbackWith`, время из `REQUEST_TIME_FLOAT` вычисляется в контроллере. Проверка: `admin-cancellation.php`, `free-cancellation-barrier.php`, `hold-consent-migration.php`, `payment-refund.php` зелёные. Эталон отмены (204, 403, 404, 409) совпадает. Трасса содержит `FOR SHARE` роли перед `FOR UPDATE` мероприятия и `ROLLBACK` у отказов. Граница 30 минут (ровно и на микросекунду позже) — по тестам `refactor-api-booking-rules`, они зелёные.
- [ ] 4.3 Перевести на обёртку `RegistrationRateLimit`, `FreeRegistration` (`savepoint`/`rollbackToSavepoint` `allocation`; отказ фиксируется в `run`, исключение бросается после него) и `SeatInventory` (`allocate`, `transition`, `requireActive` с прежними текстами). Проверка: `registration-rate.php`, `free-registration.php`, `seats.php`, `capacity.php`, `registration-owner-lock-order.php` зелёные. Трасса отказа «нет мест» совпадает: `SAVEPOINT allocation` → `ROLLBACK TO SAVEPOINT allocation` → `INSERT registration_refusals` → `COMMIT`.
- [ ] 4.4 Конкурентные прогоны регистрации до и после: `infra/last-seat` (последнее место) и `infra/load32` (32 параллельных оформления), по три прогона на ревизию. Проверка: в каждом прогоне выделено ровно столько мест, сколько было доступно, остальные получили штатный отказ, остаток неотрицателен, `registration-owner-lock-order.php` и журнал PostgreSQL без `40P01`, ответов 5xx нет. Итоги записаны в `load/` до и после.
- [ ] 4.5 Точка остановки (design, D7): `make test` зелёный, сверка SQL и эталон Account и Registration совпадают, состояние записано здесь. Проверка: запись о статусе и результатах в этой задаче.

## 5. Платежи

- [ ] 5.1 `GatewayWebhook` → ленивый `GatewayNotificationRepository` с переносом сборки сравнения повтора. Конструктор `(GatewayConfig, GatewayNotificationRepository)`, других зависимостей нет. `payment-uuid.php` получает обработчик через `appService()`. Проверка: `payment-notifications-http.php`, `payment-uuid.php` зелёные. Эталон `wh-*` совпадает. Неверная подпись при остановленной БД даёт 403. Время ответа под нагрузкой уведомлений (`baseline/webhook-load.py`, 3×300 при 10 потоках) не хуже эталона и значительно меньше 10 с.
- [ ] 5.2 `HoldWithdrawalController` → `HoldWithdrawalRepository` и сервис `HoldWithdrawal`. `PaymentNotifications` создаётся на соединении сервиса внутри транзакции. Четыре отказа идут через `rollbackWith`, исходы 202/204 — через фиксацию. Проверка: `payment-withdrawal-order.php`, `hold-consent-migration.php`, `paid-checkout.php` зелёные. Эталон `w-*` совпадает. Трасса: `FOR UPDATE` мероприятия → `FOR UPDATE OF h` → … в прежнем порядке, вызов `applyCapturedWithdrawal` в той же транзакции и том же `pid`.
- [ ] 5.3 Перевести на обёртку `PaidHold` (4 транзакции; `reserve` с точкой `allocation` и фиксацией отказа), `PaymentNotifications` (`processNext`, `requireActive`, точка `confirmation`), `PaymentReconciliation`, `HistoricalPaymentReview` (`SET TRANSACTION`/`SET LOCAL` первым оператором, точка `historical_replay` поверх `confirmation`). Проверка: зелёные `paid-hold.php`, `paid-checkout-gateway.php`, `payment-create.php`, `payment-constraints.php`, `paid-last-seat.php`, `payment-notifications.php`, `payment-reconciliation.php`, `rescheduled-payment-boundary.php`, `payment-refund.php`, `historical-payment-review.php`, `registration-owner-lock-order.php`. Трассы конфликта 23505, `seat_conflict` и неожиданного исхода исторического повтора совпадают.
- [ ] 5.4 Платный маршрут со сбоями двойников. Сначала детерминированный эталон `baseline/after` со сбоями по шагам: таймаут создания с фиксацией и без, дубликат и задержка уведомления, таймаут возврата «шлюз зафиксировал и не ответил». Затем прогон при `make chaos-default`: группа из двух коллег, оплата, отмена участия с возвратом, отказ от неоплаченной брони, поздняя оплата до и после начала (`infra/paid-checkout/tests/late-refund.sh`, режимы `normal`, `restart`). Проверка: `diff -r baseline/before baseline/after` пуст. При случайных сбоях у двойника один платёж на бронь и не больше одного возврата на операцию, места сходятся с БД, письма приходят по одному разу.
- [ ] 5.5 Обновление стенда с незавершёнными бронью, платежом и возвратом с `<base>` на новую ревизию (по образцу `stand/upgrade.sh` payments-change). Проверка: операции завершают процессы нового поколения без повторного финансового эффекта.

## 6. Правила, сверка и документы

- [ ] 6.1 Архитектурный тест `tests/api-architecture.php` (запись в манифест, `ci: true`, требования TECH-001, API-001). Он проверяет три правила:
  - в классах маршрутов Account, Registration, Seats из `services.yaml` нет `->prepare(`, `->query(`, `->exec(`, `beginTransaction` и литералов SQL;
  - в `src/Account`, `src/Registration`, `src/Seats` нет `beginTransaction`, `->commit(`, `->rollBack(`, `inTransaction` и литералов `SAVEPOINT`;
  - `getenv`/`$_ENV`/`$_SERVER[` встречаются только в классах конфигурации.

  Проверка: тест зелёный. На временной копии с добавленным `prepare` в контроллер тест падает (проверка записана здесь).
- [ ] 6.2 Итоговая сверка: `sql/compare.sh` против `<base>`, трассы `trace/before` и `trace/after`, эталон ответов. Проверка: наборы фрагментов совпадают побайтно, кроме явного списка, SHA-256 записаны в `sql/result.txt`. Трассы совпадают по каждому запросу. `diff -r baseline/before baseline/after` пуст. `git diff <base> -- apps/api/tests` меняет только создание объектов, а предикаты утверждений дословно прежние.
- [ ] 6.3 Обновить `apps/api/AGENTS.md`: слои «контроллер → сервис операции → репозиторий», именование, `Transactions` (`run`, `nested`, `rollbackWith`, `requireActive`, точки сохранения), ленивость сервисов контроллеров, `RegistrationConfig`, оставшиеся непереведёнными Content и Organizer. Обновить `docs/architecture/overview.md`: абзац о модулях со ссылкой на change. Проверка: документы соответствуют коду (пути и имена классов существуют, `grep` по упомянутым классам находит файлы).
- [ ] 6.4 Итоговые проверки. Проверка: `make quality` — код 0; `make test` — без ошибок, число пропущенных по манифесту не выросло; `make test-ci` зелёный; `openspec validate refactor-api-thin-controllers --strict` проходит. Перечислить, что не проверялось (например, задержку уведомления до 10 минут, если её не воспроизводили).
