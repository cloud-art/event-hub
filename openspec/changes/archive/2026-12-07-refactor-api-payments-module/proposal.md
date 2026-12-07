# Proposal

## Why

Платёжный модуль — самая рискованная часть рефакторинга, поэтому идёт последним. Сюда входят:
- бронь на 15 минут;
- создание платежа с `Idempotency-Key`;
- приём подписанных уведомлений с ответом до 10 секунд;
- обработка повторов и задержек;
- поздняя оплата;
- сверка неизвестных результатов;
- возвраты и ручная сверка.

Соединения открываются в `GatewayWebhook` и пяти консольных скриптах. Клиент шлюза создаётся прямо в коде. Статический фасад `VerifiedSession::handle`, оставленный account-change для непереведённых модулей, всё ещё используется `HoldWithdrawalController`. Это шестая, завершающая часть рефакторинга: после неё в API не остаётся прямых подключений.

## What Changes

- `PaidHold`, `GroupPayment`, `CheckoutState`, `PaymentNotifications`, `PaymentReconciliation`, `PaymentRefunds`, `HistoricalPaymentReview` и `PaymentUuid` становятся сервисами. Клиент шлюза (Guzzle) — сервис, настроенный из `GATEWAY_URL`, `GATEWAY_SHOP_ID` и `GATEWAY_SECRET`.
- `GatewayWebhook`, `HoldWithdrawalController` и `PaidCheckoutHandler` (выделен в registration-change) получают зависимости через конструктор.
- SQL, транзакции, ключи идемпотентности, сравнение повторных уведомлений и порядок «внешний вызов вне транзакции инвентаря» переносятся без изменений.
- `payment-notifications.php`, `payment-reconciliation.php` и `payment-refunds.php` переходят на `LoopCommand`. `payment-review.php` и `historical-payment-review.php` становятся командами с прежним интерфейсом.
- Удалить статический фасад `VerifiedSession::handle` и убедиться, что в `src` и `bin` нет создания `\PDO`, кроме фабрики соединения.

## Capabilities

### New Capabilities

### Modified Capabilities

- `api-code-quality`: доступ к данным только через сервисы приложения и сохранение транзакционных границ мест и платежей. Требование становится верным для всего API только после этого change, поэтому дельта перенесена сюда из `complete-delivery-readiness`. Спецификация `api-code-quality` появляется при архивации `clean-api-code-quality`.

## Impact

- **Код:** платёжные классы в `apps/api/src/Registration/`, `apps/api/src/Account/VerifiedSession.php`, `apps/api/bin/payment-*.php`, `historical-payment-review.php`; все платёжные тесты манифеста.
- **Требования:** PAY-001–004, REG-002, REG-004, NFR-001, OPS-004, TECH-003, API-001.
- **Зависит от:** `refactor-api-registration-module` (выделен `PaidCheckoutHandler`) и всех предыдущих частей, иначе фасад не удалить.
- **Открытых продуктовых вопросов нет.** Решения по поздней оплате (1.2) и письменные правила возврата не меняются.
