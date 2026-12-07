# Tasks

Предусловие: `refactor-api-service-foundation` выполнен; `make test` зелёный. Снять эталон ответов маршрутов `/api/v1/accounts*`, `/api/v1/sessions/{client}`, `/api/v1/me/events*` для cookie, Bearer, гостя, чужого Origin, OPTIONS и просроченного токена.

  Эталон снят 7 декабря 2026 года до изменений кода: [baseline/](baseline/). Стенд `baseline/compose.yaml`: API — образ из рабочего дерева, БД в tmpfs, проект `eh-acct-k4m7-base`. Сценарий — `baseline/capture.sh`, ответы — `baseline/before/`: 67 ответов (код, заголовки без Date/Host/X-Powered-By, тело; токены и срок cookie заменены метками) и две выборки из БД. Сняты создание и подтверждение аккаунта, восстановление, запасная страница `/confirm-email`, вход, обновление и выход для `browser` и `token`, кабинет для гостя, Bearer, cookie, чужого Origin и без Origin, OPTIONS, просроченный токен доступа, истёкшая cookie-сессия, а также 11 ответов при остановленной БД. Повторное снятие на новом стенде совпало побайтно.

## 1. Аутентификация

- [x] 1.1 Сделать `VerifiedSession` сервисом с прежней сигнатурой `handle`, оставить статический фасад с делегированием и пометкой «переходный». Проверка: эталон 401, 403 и 204 и заголовки CORS совпадают; `sessions.php` и `account-events.php` проходят.
  - В PHP у класса не может быть статического и обычного метода с одним именем, поэтому сервисом стал `App\Account\SessionGuard`, у которого `handle(Request, string $methods, string $allowedHeaders, callable $action)` имеет прежнюю сигнатуру. Сервис получает `ConnectionFactory` и `AccountOrigin`. Статический `VerifiedSession::handle` (докблок «Переходный статический фасад») делегирует `SessionGuard`, создавая на каждый вызов свою фабрику, как и прежнее `new \PDO`. Сессия читается на общем соединении, которое затем получает `$action`. Соединение открывается после разбора заголовков.
  - Эталон: образ пересобран из рабочего дерева, затем `capture.sh after` и `diff -r before after` — различий нет, все 138 файлов совпали. Совпали 204/403 на OPTIONS, 401 и 403 `forbidden_origin`, заголовки CORS, `Vary` и `Cache-Control`. При остановленной БД OPTIONS вернул 204, гость — 401, cookie без Origin — 403, `/confirm-email` — 302: соединение не открывается раньше, чем до переноса.
  - `EVENTHUB_TEST_FILTER=sessions make test` → OK (1 test); `EVENTHUB_TEST_FILTER=account make test` → `accounts.php` и `account-events.php` прошли. В полном `make test` прошли и модули на фасаде: `registration-api.php`, `organizer-invariants.php`, `free-cancellation-barrier.php` и другие.

## 2. Контроллеры и доставка писем

- [x] 2.1 Перевести `AccountController`, `SessionController`, `AccountEventsController`, `VerificationDelivery` и `AccountOrigin` на внедрение соединения и конфигурации `ACCOUNT_*`. Проверка: поиск `new \PDO` и `getenv(` в `src/Account` пуст, кроме объявления параметров в конфигурации; `accounts.php`, `sessions.php`, `account-events.php`, `payment-refund-boundary.php` и `payment-withdrawal-order.php` зелёные.
  - Конфигурация модуля объявлена в `App\Account\AccountConfig`: `ACCOUNT_WEB_ORIGIN`, `ACCOUNT_RECOVERY_WEB_ORIGIN`, `ACCOUNT_LOCALHOST_LOGIN` вместе с `APP_ENV`, `EVENTHUB_DEV_ALIASES`, `SMTP_URL`, `MAIL_FROM` и `GATEWAY_PUBLIC_ORIGIN`. Как и `ConnectionFactory`, она читает значения при обращении, а не через `%env()%` контейнера. Причины две: тесты (`sessions.php`) меняют окружение через `putenv` после сборки ядра; статическим фасадам для Registration нужна та же конфигурация без контейнера.
  - Контроллеры получают из контейнера `ConnectionFactory`, а не `\PDO`, поэтому соединение по-прежнему открывается при первом SQL. Кроме того, их зависимости: `AccountOrigin` (сервис `forBrowser()`/`permits()`; статические `browserOrigin()`/`allowed()` — переходный фасад для Registration), `AccountConfig` и `SessionGuard`. `debug:container`: `AccountEventsController` — аргументы `SessionGuard`, `AccountConfig`. `VerificationDelivery` получает `AccountConfig` (по умолчанию `new AccountConfig()`, прежние три аргумента тестов не изменились). SQL, сроки сессий, хеширование, формат токенов и CORS не менялись.
  - `grep -rn 'new \\PDO\|new PDO\|getenv(' apps/api/src/Account` находит только 7 строк в `AccountConfig.php`, в объявлении параметров.
  - `accounts.php`, `sessions.php`, `account-events.php`, `payment-refund-boundary.php`, `payment-withdrawal-order.php` прошли по фильтрам, в полном `make test` и в `make test-ci`. В двух последних тестах `new AccountEventsController()` заменён функцией `accountEvents()`, которая собирает контроллер, как контейнер. Утверждения не менялись.
- [x] 2.2 Перенести `bin/account-mail.php` на `LoopCommand`. Проверка: письма подтверждения адреса и восстановления доставляются в Mailpit тестового стенда по одному разу, в том числе после включения задержки SMTP.
  - Команда `App\Account\AccountMailCommand` (`eventhub:account-mail`, наследник `LoopCommand`). Шаг — `VerificationDelivery::deliverNext()`; доставка пересоздаётся на новом соединении после его потери. При пустой очереди — пауза 1 с. Недопустимый `ACCOUNT_WEB_ORIGIN` проверяется в `initialize()` до первого шага. `bin/account-mail.php` — обёртка `BinScript::run('eventhub:account-mail')`; команды в compose-файлах не менялись.
  - Стенд [mail/](mail/): `compose.yaml` — БД в tmpfs, API и `account-mail` из образа рабочего дерева с командой `php bin/account-mail.php`, Toxiproxy `smtp` перед Mailpit, как в `product-test`. Сценарий — `mail/mail-check.sh`. Прогон после изменений: `mail/after.log`, код 0. Порядок проверки:
    - спокойный SMTP: подтверждение RU и восстановление EN;
    - медленный SMTP: toxic `latency` 3500±1000 мс на каждый ответ сервера, как `slow` у `mail-chaos`; подтверждение EN пришло за 18 с, восстановление RU — за 22 с;
    - выключенный SMTP: письмо пришло через 54 с после включения, по повтору, в журнале одна строка «запланирован повтор»;
    - после ожидания дольше интервала повтора (65 с) — ровно по одному письму каждого вида и всего 5 писем в Mailpit; неотправленных токенов 0.

    Ссылки из писем приняты API: подтверждение — 204, смена пароля — 204, вход с новым паролем — 200. Тот же сценарий на образе до изменений (`mail/before.log`) дал те же результаты.
  - Отказы совпали с прежними: при недопустимом адресе сайта — то же необработанное `InvalidArgumentException` и код 255. Отличие одно, по решению foundation о `LoopCommand`: при недоступной БД процесс не завершается с кодом 255 и текстом драйвера, а пишет одну строку «Нет подключения к БД (SQLSTATE 08006). Ожидание БД: …» и ждёт.

## 3. Сквозная проверка и документы

- [x] 3.1 Браузерный сценарий: регистрация, подтверждение email по ссылке, вход с карточки и возврат на неё, кабинет на RU/EN, выход; Bearer-клиент читает те же участия (API-001). Проверка: сценарии из манифеста (`account-entry.cjs`, `account-return-path.mjs`, `account-events.cjs`) проходят.
  - Сценариев не было в манифесте. Добавлены записи:

    | Запись | Требования | Как запускается |
    | --- | --- | --- |
    | `web/account-entry.cjs` | REG-005, UI-001 | раннер `make test` |
    | `web/account-return-path.mjs` | REG-005 | раннер `make test` |
    | `web/account-events.cjs` | REG-005, API-001, UI-003 | `external`: стенд `infra/test/account-browser.sh` |

    Чтобы `account-return-path.mjs` работал в образе раннера, в `infra/test/api.Dockerfile` добавлено копирование `apps/web/features/login/model`.
  - `account-events.cjs` нужны один сайт для cookie (TLS-прокси на `web.eventhub.test`/`api.eventhub.test`), `account-mail` с Mailpit и открытая бесплатная запись. Поэтому сценарий запускает отдельный стенд `infra/test/account-browser.sh`: образы `make test`, экспорт с одним онлайн-мероприятием, снимок флага `free-registration-public`. После него `infra/test/account-browser-bearer.php` входит заказчиком и коллегой Bearer-клиентом и cookie-сессией и сравнивает ответы `/me/events` и `/me/events/{id}` на RU и EN. Команда описана в `docs/operations/tests.md`.
  - Сценарии отставали от интерфейса темы B: в `account-entry.cjs` ожидалась ссылка «Назад», а с мероприятием она называется «К мероприятию»; в `account-events.cjs` изменились форма группы (флажок своего места) и выход (меню профиля в шапке, возврат на главную). Ожидания приведены к текущему интерфейсу, проверки не убраны.
  - `EVENTHUB_TEST_FILTER=web/account make test`: 4 теста, 3 прошли (`account-cancellation`, `account-entry`, `account-return-path` — 3/3 подтеста), `account-events` пропущен как `external`.
  - `TMPDIR=<scratchpad> sh infra/test/account-browser.sh` → код 0. Сценарий прошёл весь путь: подтверждение по письму из Mailpit, вход с карточки с возвратом, запись коллеги, кабинет и трансляция у коллеги, время Новосибирск/Москва, смена аккаунтов, «Мероприятие недоступно» для чужого, повтор после ошибки. Затем 8 сравнений «Bearer 200, cookie 200, участия account-lesson — совпадают». Проект стенда и временный каталог удалены.
- [x] 3.2 Отметить модуль Account перенесённым и описать переходный фасад в `apps/api/AGENTS.md`. Проверка: `make quality` и `make test` зелёные.
  - В `apps/api/AGENTS.md` (раздел «Контейнер, команды и фоновые процессы») добавлены два пункта. «Переведённые модули»: Account, `AccountConfig`, фабрика вместо `\PDO` для ленивого соединения. «Переходные фасады»: `VerifiedSession::handle` → `SessionGuard::handle`, `AccountOrigin::browserOrigin/allowed` → `forBrowser/permits`, кто вызывает, кто удаляет.
  - `make quality` → код 0: oxlint, oxfmt, phpstan «No errors», php-cs-fixer 0 файлов. `make test` → 58 тестов: 46 прошли, 12 пропущены, 0 падений. До изменений было 55/44/11; добавились три записи `web/account-*`, одна из них `external`. `make test-ci` → OK (36 tests).
