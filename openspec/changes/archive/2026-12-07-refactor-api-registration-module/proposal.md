# Proposal

## Why

Модуль записи содержит самые чувствительные правила кроме денег: учёт мест (`SeatInventory`), бесплатную запись группы, отмену с границей 30 минут, допуск по флагам и ограничение частоты, поток остатка и письма-подтверждения. Соединения здесь открываются в `RegistrationController` (`$db ??= new \PDO`), `RegistrationStreamController`, `bin/confirmations.php`, `bin/registration-flags.php` и `bin/resolve-registration-owner.php`. `RegistrationController` к тому же смешивает бесплатную запись и платный checkout. Это пятая часть рефакторинга.

## What Changes

- `SeatInventory`, `FreeRegistration`, `RegistrationParticipants`, `RegistrationFlags`, `FlagSnapshot`, `RegistrationRateLimit`, `ConfirmationDelivery`, `RegistrationMail` становятся сервисами.
- `RegistrationController`, `RegistrationStreamController` и `RegistrationCancellationController` получают зависимости через конструктор, включая сервис `VerifiedSession`.
- Платную ветку `RegistrationController` (конфигурация шлюза, `PaidHold`, `GroupPayment`, `CheckoutState`) вынести без изменения кода в отдельный класс `PaidCheckoutHandler`. Его внедрением и внутренностями занимается `refactor-api-payments-module`.
- SQL, блокировки `FOR UPDATE` и `FOR SHARE`, порядок захвата блокировок владельца группы и события, границы транзакций и проверки времени (`statement_timestamp()`, `to_timestamp(received)`) переносятся без изменения текста.
- `bin/confirmations.php` переходит на `LoopCommand`. `registration-flags.php` и `resolve-registration-owner.php` становятся командами с прежним интерфейсом.

## Capabilities

### New Capabilities

### Modified Capabilities

Нет: правила записи, мест, отмены, допуска и писем не меняются (`skip_specs: true`).

## Impact

- **Код:** `apps/api/src/Seats/`, `apps/api/src/Registration/` (кроме платёжных классов из payments-change), `apps/api/bin/confirmations.php`, `registration-flags.php`, `resolve-registration-owner.php`; тесты из манифеста с REG-*, EVT-002, NFR-001/002, OPS-002.
- **Требования:** REG-001–006, EVT-002, NFR-001, NFR-002, OPS-002, ACL-001 (административная отмена).
- **Зависит от:** `refactor-api-account-module`. С content-change и organizer-change связан только через уже внедрённые сервисы.
- **Открытых продуктовых вопросов нет.**
