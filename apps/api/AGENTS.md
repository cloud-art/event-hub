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

Основа — `refactor-api-service-foundation`; модули переводятся на неё отдельными changes
(`openspec/changes/complete-delivery-readiness/design.md`, D4). Непереведённые классы и `bin/*.php`
по-прежнему создают `new PDO(getenv(...))` сами; новое не добавлять так.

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
  не открывают соединение. Без аргументов (прямой вызов из тестов) контроллеры, как раньше, создают сессию
  с собственной фабрикой на вызов и сервисы на соединении операции. Команды: `eventhub:confirmations`
  (`LoopCommand`), `eventhub:registration-flags` (`LoopCommand`, `--once`) и `eventhub:resolve-registration-owner`;
  `bin/confirmations.php`, `bin/registration-flags.php` и `bin/resolve-registration-owner.php` — обёртки
  `BinScript::run(<команда>, <параметры>)` с прежними аргументами и кодами выхода.
  Платная ветка оформления вынесена без изменений кода в `PaidCheckoutHandler` (сам создаёт `Client`, `PaidHold`,
  `GroupPayment`); её внедрение и остальные платёжные классы — `refactor-api-payments-module`.
- Переходные фасады модуля Account — только для непереведённых модулей, новые вызовы не добавлять:
  статический `VerifiedSession::handle(...)` делегирует сервису `SessionGuard::handle(...)` с той же сигнатурой
  (своё соединение на каждый вызов, как раньше); статические `AccountOrigin::browserOrigin()` и `allowed()`
  делегируют `forBrowser()` и `permits()`. Вызывают их `OrganizerController` (Organizer), `HoldWithdrawalController`
  и `PaidCheckoutHandler` (платёжная часть Registration); новый код получает `SessionGuard` или `AccountOrigin`
  через конструктор. Так же переходный статический `RegistrationMail::send()` (вызывают `PaymentRefunds`
  и `bin/payment-review.php`) делегирует сервису `RegistrationMail::deliver()`. Фасады удаляет
  `refactor-api-payments-module`.
- Ядро собирается с `debug=false`: кеш контейнера в `var/cache/<APP_ENV>` не обновляется сам. После
  изменения `config/` или классов при запуске из смонтированного каталога удалить `var/cache/`.
