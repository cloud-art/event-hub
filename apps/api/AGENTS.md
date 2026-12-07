# Symfony API — WIP

Перед работой прочитать корневой `AGENTS.md` и документы затронутого требования.

- Обязательный стек: PHP 8.5, Symfony 8.1, PostgreSQL.
- API предназначен для Next.js и будущего мобильного приложения.
- Бизнес-правила мест, записи, оплаты и доступа принадлежат этому приложению.
- Контент поступает только из Битрикса через согласованный контракт.
- Для операций с местами явно определять транзакционную границу и защиту от конкуренции.
- Не выполнять медленные внешние запросы под блокировкой инвентаря мест.
- Проверять права организатора на конкретное мероприятие, включая экспорт.
- Для внешних операций учитывать повторы и неизвестный результат после таймаута.
- Redis не использовать как источник истины о местах.
- Схему, состояния, контракты и расположение модулей определить до реализации соответствующей задачи.

## Контейнер, команды и фоновые процессы

Основа — `refactor-api-service-foundation`; модули переводились на неё отдельными changes
(`openspec/changes/complete-delivery-readiness/design.md`, D4). Рефакторинг Account, Seats, Registration и платежей
завершён (`refactor-api-payments-module`, шестая часть): в их коде нет прямых подключений, клиентов шлюза и запасных
путей создания зависимостей. Не переведены и по-прежнему сами создают `new \PDO(getenv(...))` или сервисы:
модуль Content (`EventProjection`, `ImportStatusController`), модуль Organizer (`OrganizerController`,
`BitrixOrganizerController`, `Participants`), `EventController` и скрипты `bin/sync.php`, `bin/staff-role.php`,
`bin/bitrix-staff-link.php`, `bin/participant-exports.php` — их переводят отдельные changes (`refactor-api-organizer-module`
отложен). Новое так не добавлять.

- Сервис. Класс в `src/` регистрируется автоматически (`config/services.yaml`, автосвязывание по типам
  конструктора). Соединение — параметр `\PDO` (контейнер передаёт общее соединение из
  `App\Infrastructure\Database\ConnectionFactory`) или сама фабрика, если подключение нужно позже.
  Скалярные параметры задавать `#[Autowire('%kernel.project_dir%')]` или в `services.yaml`.
  Новый контроллер маршрута объявить в `services.yaml` с тегом `controller.service_arguments`.
  Тест по-прежнему может создать класс напрямую со своим `PDO`.
- Конфигурация подключения — только `DB_DSN`, `DB_USER`, `DB_PASSWORD` и `PGOPTIONS`; фабрика читает их
  при подключении и не раскрывает параметры в тексте ошибки (`ConnectionUnavailable`).
- Команда. Класс с `#[AsCommand('eventhub:<имя>', '<описание>')]`, наследник
  `Symfony\Component\Console\Command\Command`; вывод — `$output`, ошибки — `Stderr::of($output)`.
  Запуск: `php bin/console eventhub:<имя>`, список: `php bin/console list eventhub`.
  Если на старый `bin/<имя>.php` ссылаются compose-файлы, протоколы или README, он остаётся обёрткой
  `App\Infrastructure\Console\BinScript::run('eventhub:<имя>')`: прежние вывод, коды выхода
  и необработанные исключения сохраняются.
- Фоновый процесс. Команда-наследник `App\Infrastructure\Worker\LoopCommand` реализует
  `step(\PDO $db, $output): bool` (`false` — очередь пуста). Базовый класс вызывает `workerBoundary()`
  (выпуск без перерыва, OPS-001), делает паузу при пустой очереди и ждёт недоступную БД с нарастающей
  паузой, записав одну строку причины. Шаг не должен оставлять работу наполовину между вызовами:
  процесс старого поколения останавливается только на границе шага (код 73). Обработчика сигналов нет
  (в образе нет `pcntl`): SIGTERM завершает процесс сразу.
- Переведённые модули. Account (`refactor-api-account-module`): `AccountController`, `SessionController`,
  `AccountEventsController`, `SessionGuard`, `AccountOrigin`, `VerificationDelivery` и команда
  `eventhub:account-mail` (`bin/account-mail.php` — обёртка) получают соединение через `ConnectionFactory`
  и конфигурацию через `AccountConfig` — единственное место чтения окружения модуля (`ACCOUNT_*`, `SMTP_URL`,
  `MAIL_FROM`, `GATEWAY_PUBLIC_ORIGIN`, `APP_ENV`, `EVENTHUB_DEV_ALIASES`; значения читаются при обращении,
  как в фабрике). HTTP-контроллер, у которого OPTIONS и отказы до проверки сессии не должны зависеть от БД,
  получает фабрику, а не `\PDO`: соединение откроется только при первом запросе к БД.
  Seats и Registration без платёжной части (`refactor-api-registration-module`): `SeatInventory`, `FreeRegistration`,
  `RegistrationFlags`, `RegistrationRateLimit`, `ConfirmationDelivery`, `RegistrationMail` — сервисы с `\PDO`
  в конструкторе (транзакции и блокировки остаются в классах; `FreeRegistration` создаёт `SeatInventory` на своём
  соединении, чтобы выделение мест шло в его транзакции). `RegistrationParticipants` и `FlagSnapshot` — чистые
  статические функции без состояния. `RegistrationController`, `RegistrationCancellationController` и
  `RegistrationStreamController` получают `SessionGuard`, фабрику и сервисы модуля через конструктор; сервисы,
  которые получают контроллеры, объявлены `lazy` в `services.yaml`, поэтому OPTIONS и отказы до проверки сессии
  не открывают соединение. Зависимости обязательны: тест получает контроллер из контейнера помощником
  `tests/fixtures/app-service.php` (`appService(<класс>)`, новое ядро и соединение на вызов). Команды: `eventhub:confirmations`
  (`LoopCommand`), `eventhub:registration-flags` (`LoopCommand`, `--once`) и `eventhub:resolve-registration-owner`;
  `bin/confirmations.php`, `bin/registration-flags.php` и `bin/resolve-registration-owner.php` — обёртки
  `BinScript::run(<команда>, <параметры>)` с прежними аргументами и кодами выхода.
  Платежи (`refactor-api-payments-module`): `PaidHold`, `GroupPayment`, `CheckoutState`, `PaymentNotifications`,
  `PaymentReconciliation`, `PaymentRefunds`, `HistoricalPaymentReview` — сервисы с `\PDO` (и клиентом шлюза)
  в конструкторе; SQL, транзакции, блокировки, ключи идемпотентности и порядок «внешний вызов вне транзакции
  инвентаря» не менялись. `GatewayConfig` — единственное место чтения `GATEWAY_URL`, `GATEWAY_SECRET`, `GATEWAY_SHOP_ID` (при обращении;
  `GATEWAY_PUBLIC_ORIGIN` для ссылок кабинета по-прежнему читает и `AccountConfig`); клиент шлюза —
  сервис `GuzzleHttp\ClientInterface` (фабрика `GatewayConfig::client()`: base_uri `GATEWAY_URL`, Basic-аутентификация
  магазина; тайм-ауты и `Idempotency-Key` задают вызывающие классы). `PaidCheckoutHandler` получает ленивые `PaidHold`,
  `GroupPayment`, `CheckoutState`, `AccountOrigin` и конфигурацию; проверка конфигурации и ответ 503 остались в нём.
  `GatewayWebhook` получает только фабрику соединения и `GatewayConfig` (секрет): в приём уведомления не добавлять
  сетевых и тяжёлых зависимостей — шлюз ждёт `2xx` за 10 секунд. `HoldWithdrawalController` получает `SessionGuard`.
  Где операция обязана идти в транзакции и под блокировкой вызывающего, сервис создаётся на его соединении
  (`PaymentNotifications` в отказе от брони и сверке, `PaidHold` в `GroupPayment`, `SeatInventory`). `PaymentUuid` —
  чистая статическая функция. Команды: `eventhub:payment-notifications`, `eventhub:payment-reconciliation`,
  `eventhub:payment-refunds` (`LoopCommand`; без `GATEWAY_SECRET` сверка и возвраты не стартуют, как раньше),
  `eventhub:payment-review` и `eventhub:historical-payment-review` (прежние аргументы, вывод и коды выхода);
  `bin/payment-*.php` и `bin/historical-payment-review.php` — обёртки `BinScript::run`.
- Переходный фасад — только для отложенного модуля Organizer, новые вызовы не добавлять: статический
  `VerifiedSession::handle(...)` делегирует сервису `SessionGuard::handle(...)` с той же сигнатурой (своё соединение
  на каждый вызов). Его вызывает только `OrganizerController` (и заглушка в `tests/organizer-invariants.php`);
  удаляет фасад `refactor-api-organizer-module`. Статические `AccountOrigin::browserOrigin()/allowed()`
  и `RegistrationMail::send()` удалены.
- Ядро собирается с `debug=false`: кеш контейнера в `var/cache/<APP_ENV>` не обновляется сам. После
  изменения `config/` или классов при запуске из смонтированного каталога удалить `var/cache/`.
- Проверки: `make quality`, `make test`; новый тест — запись в `tests/manifest.yaml`
  (`docs/operations/tests.md`).
