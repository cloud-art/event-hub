# Design

## Context

Состояние кода на 7 декабря 2026 года (после `refactor-api-payments-module`):

- `OrganizerController::handle` обслуживает маршруты `organizer_navigation`, `organizer_events`, `organizer_participants`, `organizer_export`, `organizer_export_status`, `organizer_export_file`. Сессию проверяет статический `VerifiedSession::handle`: на каждый вызов он создаёт `SessionGuard` с новой `ConnectionFactory`. Внутри обратного вызова на соединении сессии создаётся `new Participants($db)` и выполняется SQL контроллера. Это проверка свежей роли, создание и чтение задания выгрузки. `\PDOException` превращается в 503 `unavailable`. `ConnectionUnavailable` не является `\PDOException` и даёт 500; так и остаётся.
- `BitrixOrganizerController::read` (`/internal/bitrix/organizer/{id}`) сначала сверяет `Bearer` с `getenv('BITRIX_STATUS_TOKEN')` (403 без БД), затем делает `new \PDO(getenv('DB_*'))`. Ответ — только `accountId` подтверждённого аккаунта с ролью `organizer`, привязанного к пользователю Битрикса.
- `Participants` содержит SQL назначенных мероприятий (с `SeatInventory::HALL_BALANCE_SQL` и `EventProjection::localize`), страницы и потокового чтения участников, журнала, а также `prepareNext`: транзакция, `FOR UPDATE SKIP LOCKED`, `SAVEPOINT prepare_export`, построение CSV, повторная проверка прав, `UPDATE` состояния.
- `bin/participant-exports.php` — бесконечный цикл: `workerBoundary()`, `prepareNext()`, пауза 1 с при пустой очереди. С `--once` только в первом аргументе — один шаг без границы поколения, код 0. Запускается как сервис `participant-exports` (`compose.prod.yaml`, `compose.bitrix-catalog.yaml`). `organizer-minute.sh` и `bin-commands.php` вызывают его с `--once`.
- `bin/staff-role.php grant|revoke ID organizer|admin`: неверные аргументы — подсказка в stderr и код 2; успех — 0 без вывода; ошибка БД (например, нет аккаунта) — необработанное исключение. `bin/bitrix-staff-link.php link|unlink BITRIX_USER_ID EVENTHUB_ACCOUNT_ID`: 2 — неверные аргументы, 1 — «Привязка не изменена…», 0 — успех. Скрипты вызывают `infra/login/stand.sh`, `infra/login/tests/snapshot-route.sh`, `test_revoke.py`, `bin-commands.php`.
- Свежесть прав берётся из `organizer_source.checked_at`, который ведёт синхронизация. Отзыв назначения закрывает список и уже подготовленный файл не позднее минуты. Если свежесть прав нельзя подтвердить, ни список, ни файл не выдаются (письменный ответ заказчика, п. 7).

### Проверки доступа, которые переносятся дословно

| Место | Проверка | Ответ при отказе / журнал |
| --- | --- | --- |
| `navigation` | любая роль `staff_roles` и свежий `checked_at` (60 с) | `organizer: false`, без журнала |
| `events` | то же | 403 `forbidden`, `events.denied` |
| `participants`, `create`, `status`, `file` | назначенное мероприятие (или роль `admin`) при свежем `checked_at` до чтения | 403 `forbidden`, `<operation>.denied` |
| `participants` | повторная проверка **после** чтения страницы; страница не выдаётся, если права пропали | 403, `participants.denied` |
| `status`, `file` | задание ищется по `id`, `event_id` **и** `account_id`: чужое задание не видно | 404 `not_found`, `<operation>.denied` |
| `file` | файл не готов | 409 `unavailable`, `file.unavailable` |
| `file` | повторная проверка прав перед выдачей готового файла | 403, `file.denied`; выдача — `file.issued` |
| подготовка выгрузки | проверка прав до построения файла и повторно после него; без прав — `denied`, файл не сохраняется | `prepare.denied` / `prepare.ready` / `prepare.failed` |
| служебный маршрут Битрикса | токен до БД; аккаунт подтверждён и имеет роль `organizer` | 403 без тела |

Порядок проверок и SQL — часть поведения. Тест `organizer-invariants.php` проверяет повторную проверку после чтения страницы через представление `organizer_source`, свежее только при первом обращении.

## Goals / Non-Goals

**Goals:**
- в модуле Organizer и его скриптах нет `new \PDO`, `getenv` и `VerifiedSession`; класс фасада удалён;
- SQL модуля находится в репозиториях; текст запросов и порядок проверок доступа совпадают с эталоном;
- транзакция подготовки выгрузки идёт через общую обёртку с прежней границей и прежним исходом при ошибке;
- три скрипта стали командами Console с прежним интерфейсом, а старые пути — обёртками;
- после change (и `refactor-api-content-module`) в API нет прямых подключений и переходного фасада; документы фиксируют завершение рефакторинга.

**Non-Goals:**
- изменение правил доступа, свежести прав 60 с, ролей и полномочий на отмену. Административная отмена — `RegistrationCancellationController::cancelAsAdmin`, она переведена `refactor-api-registration-module`, её SQL переносит `refactor-api-thin-controllers`;
- изменение лимита 15 000, формата CSV, имени файла, журнала, кодов ответов;
- исправление 500 при `ConnectionUnavailable` в кабинете организатора: это изменение ответа, отдельный change;
- изменение длительности транзакции подготовки выгрузки (файл строится внутри транзакции с блокировкой задания, как сейчас);
- перенос данных участников в Битрикс или расширение ответа служебного маршрута.

## Decisions

### D1. Фасад удаляется, `OrganizerController` получает `SessionGuard`

`OrganizerController(SessionGuard, OrganizerAccessRepository, ParticipantRepository, ParticipantExportRepository, ParticipantAuditRepository)`. Сессия проверяется прежним вызовом `$this->sessions->handle($request, <методы>, 'Authorization', ...)`. Методы для `create` — `POST`, иначе `GET`. Тело обратного вызова переносится как есть, но SQL вызывается через репозитории. `try/catch (\PDOException)` → 503 остаётся вокруг вызова.

Репозитории объявлены `lazy: true` в `services.yaml`, как сервисы Registration. Их `\PDO` — общее соединение `ConnectionFactory::connection()`, тот же объект, который `SessionGuard` передаёт в обратный вызов. Поэтому OPTIONS и отказы 401/403 до проверки сессии не открывают соединение, а запросы операции идут на соединении проверки сессии, как раньше.

Класс `VerifiedSession` удаляется. В `tests/organizer-invariants.php` заглушка `App\Account\VerifiedSession` заменяется заглушкой `App\Account\SessionGuard` с тем же поведением: вызвать действие с `$GLOBALS['db']` и аккаунтом `1`. Контроллер создаётся с этой заглушкой и репозиториями на временной сессии теста. Утверждения не меняются.

*Альтернатива:* получать контроллер в тесте через `appService()`. Отклонена: тест работает на временных таблицах одной сессии (`pg_temp`), а контейнер открывает своё соединение.

*Альтернатива:* создавать репозитории в обратном вызове на `$db` из `SessionGuard`. Отклонена: остаётся создание зависимостей в методе, против правила `api-code-quality`.

### D2. Репозитории модуля

Именование — по design `refactor-api-thin-controllers` (D1): `App\<Модуль>\<Предмет>Repository`, `\PDO` в конструкторе, группировка по предмету; ленивость — по его D2:

| Репозиторий | SQL (откуда) |
| --- | --- |
| `OrganizerAccessRepository` | свежая роль сотрудника (`OrganizerController`); назначенные мероприятия с признаками `canCancel`, `overCapacity` и локализацией (`Participants::events`); организатор по пользователю Битрикса (`BitrixOrganizerController`) |
| `ParticipantRepository` | страница участников с поиском, отменёнными и `total`; потоковое чтение строк для CSV (`Participants::page`, `rows`, `selection`) |
| `ParticipantExportRepository` | создание задания `RETURNING id,state`; чтение своего задания (`id,state` или `id,state,csv`); выбор задания из очереди `FOR UPDATE SKIP LOCKED`; запись `ready`/`denied`/`failed` (`OrganizerController`, `prepareNext`) |
| `ParticipantAuditRepository` | запись `participant_audit` (`Participants::audit`) |
| `StaffRoleRepository` | выдача и отзыв роли, привязка и отвязка пользователя Битрикса с числом изменённых строк (`bin/staff-role.php`, `bin/bitrix-staff-link.php`) |

Правила переноса:
- текст SQL копируется без изменений, включая `SeatInventory::HALL_BALANCE_SQL` и подстановку `$cols`. Порядок параметров, тип результата (`ParticipantRepository::rows` возвращает `\PDOStatement` и не материализует строки) и число обращений к БД на операцию прежние;
- методы репозиториев не принимают решений о доступе: проверка «есть ли мероприятие в назначенных» и её место в потоке остаются в контроллере и подготовке выгрузки (таблица в Context);
- `EventProjection::localize` и сборка ответа `events` остаются там же, где сейчас (в чтении назначенных мероприятий), чтобы не менять JSON;
- класс `Participants` упраздняется. Построение CSV и `prepareNext` переходят в сервис `App\Organizer\ParticipantExportPreparer`. Он создаётся на соединении шага обработчика (`new ...($db)` с репозиториями на том же `$db`), как `PaymentNotifications` в `PaymentNotificationsCommand`. После потери соединения шаг получает новое.

*Альтернатива:* оставить `Participants` единым классом и только внедрить его. Отклонена дополнением к proposal: объём включает перенос SQL в репозитории по общему образцу.

### D3. Обёртка транзакций в подготовке выгрузки

Сейчас:
1. `beginTransaction`.
2. Выбор задания `FOR UPDATE SKIP LOCKED`. Пустая очередь — `commit`, `false`.
3. `SAVEPOINT prepare_export`.
4. Проверка прав, CSV, повторная проверка, `UPDATE`, журнал.
5. Любая ошибка шага 4 — `ROLLBACK TO SAVEPOINT`, `UPDATE ... 'failed'`, журнал `prepare.failed`, `error_log` с кодом.
6. `commit`, `true`. Ошибка вне точки сохранения — `rollBack` и проброс.

После, по design `refactor-api-thin-controllers` D3 (`App\Infrastructure\Database\Transactions`):
- `Transactions::run($db, fn)` охватывает шаги 2–6. Пустая очередь — замыкание возвращает `false`, `run` фиксирует транзакцию. Ошибка вне вложенного уровня — `run` откатывает всё и пробрасывает исключение.
- Шаг 4 — `Transactions::nested($db, 'prepare_export', fn)`. При `Throwable` обёртка выполняет `ROLLBACK TO SAVEPOINT prepare_export` и пробрасывает исходное исключение. Подготовка выгрузки перехватывает его, записывает `failed` и журнал `prepare.failed`, пишет `error_log` с кодом и возвращает `true`; внешняя транзакция фиксируется. Если не удался сам откат к точке (соединение потеряно), исходное исключение уходит во внешний `run`, тот откатывает всё — как прежний `rollBack` с пробросом.
- `Transactions::run` при уже открытой транзакции точку сохранения **не** создаёт (прежняя ошибка PDO), поэтому вложенный уровень только явный, через `nested`. `RELEASE SAVEPOINT` не выполняется, как и сейчас.

Последовательность команд в БД не меняется: `BEGIN`, выбор задания, `SAVEPOINT prepare_export`, …, при ошибке `ROLLBACK TO SAVEPOINT prepare_export`, `COMMIT`. В инвентаре SQL литералы `SAVEPOINT prepare_export` и `ROLLBACK TO SAVEPOINT prepare_export` превращаются в имя `prepare_export`, которое передаётся в `nested`, а сами команды собирает обёртка. Это единственное отличие инвентаря, оно перечисляется явно. Ручных `beginTransaction`/`commit`/`rollBack`/`SAVEPOINT` в модуле не остаётся.

### D4. Конфигурация `BITRIX_STATUS_TOKEN` — общий `BitrixConfig`

`BitrixOrganizerController(App\Infrastructure\Bitrix\BitrixConfig, OrganizerAccessRepository)`. `BitrixConfig` вводит `refactor-api-content-module` (`BITRIX_STATUS_TOKEN`, `BITRIX_EXPORT_URL`), его же получает `ImportStatusController`; Organizer свой класс конфигурации не создаёт. Значение читается при обращении, а не при сборке контейнера, как в `AccountConfig` и `GatewayConfig`: тесты задают его через `putenv`. Пустой или отсутствующий токен — 403 до обращения к репозиторию. Репозиторий ленивый, поэтому без токена соединение не открывается. Ошибка подключения теперь даёт `ConnectionUnavailable` без параметров подключения в тексте вместо `PDOException`. Ответ остаётся 500, тело — стандартная ошибка ядра.

### D5. Команды с прежним интерфейсом

| Команда | Обёртка `bin/*.php` | Интерфейс |
| --- | --- | --- |
| `eventhub:staff-role` | `BinScript::run('eventhub:staff-role', ['arguments' => array_slice($argv, 1)])` | Массив аргументов проверяется в команде прежним выражением до подключения к БД. Неверно — `staff-role.php grant\|revoke ID organizer\|admin` в stderr, код 2. Успех — 0 без вывода. Ошибка БД — необработанное исключение, ненулевой код, как раньше. |
| `eventhub:bitrix-staff-link` | так же | 2 — `bitrix-staff-link.php link\|unlink BITRIX_USER_ID EVENTHUB_ACCOUNT_ID`; 1 — «Привязка не изменена. Проверьте оба ID, подтверждение аккаунта и существующие привязки.»; 0 — успех |
| `eventhub:participant-exports` | `BinScript::run('eventhub:participant-exports', ($argv[1] ?? '') === '--once' ? ['--once' => true] : [])` | Наследник `LoopCommand`: шаг — один вызов подготовки выгрузки на соединении шага, пауза `idleSeconds() = 1`. С `--once` — один шаг без границы поколения, код 0 (как `RegistrationFlagsCommand`) |

Аргументы ролей принимаются массивом (как в `ResolveRegistrationOwnerCommand`), а не именованными аргументами Console. Так неверное число аргументов даёт прежнюю подсказку и код 2, а не ошибку Console. `--once` у обработчика выгрузок распознаётся только в первом аргументе, как в старом скрипте.

*Альтернатива:* именованные опции Console. Отклонена: пришлось бы менять стенд, проверки отзыва и протоколы ради косметики.

Изменение поведения обработчика выгрузок: при недоступной БД он ждёт с нарастающей паузой и пишет одну строку причины, а не завершается с перезапуском контейнера. Граница поколения (код 73) и отсутствие обработчика сигналов — по `LoopCommand`. Шаг не оставляет работу наполовину: задание фиксируется в одной транзакции, при остановке между шагами незавершённых заданий нет.

### D6. Инвентарь SQL до и после

По образцу `archive/2026-12-07-refactor-api-payments-module/sql/`: в `sql/` этого change — копия `sql-fragments.php` и `compare.sh` с перечнем файлов модуля. Перечень: `src/Organizer/*.php`, `bin/staff-role.php`, `bin/bitrix-staff-link.php`, `bin/participant-exports.php`; соответствия перенесённого кода — «старый файл → новый файл». База — ревизия до начала change. Результат — `sql/result.txt`: отсортированные наборы фрагментов совпадают побайтно. Единственное разрешённое отличие — управляющие команды транзакции (D3), перечисленные в результате явно.

### D7. Эталон ответов

Эталон снимается до правок кода на изолированной тестовой БД, по образцу `baseline/` платёжного change. Проверяется:
- коды, заголовки (`Cache-Control`, `Content-Type`, `Content-Disposition`, CORS) и тела ответов всех маршрутов кабинета организатора;
- служебный маршрут Битрикса;
- строки `participant_audit` и `participant_exports` после сценария;
- байты CSV.

Сценарии:
- свой организатор;
- чужой организатор: 403 и `*.denied`;
- чужое задание: 404;
- сотрудник без назначения;
- администратор;
- устаревший `checked_at`;
- без сессии: 401;
- OPTIONS с разрешённым и чужим Origin;
- неверные фильтры: 400;
- поиск, `offset=100`, `includeCancelled`, `lang=en`.

Идентификаторы заменяются метками. Повторный прогон той же ревизии должен совпасть побайтно.

## Risks / Trade-offs

- [Ошибка во внедрении откроет чужой список или файл] → эталон отказов (403/404 и журнал) до и после; `organizer-invariants.php` с неизменными утверждениями; таблица проверок в Context сверяется по коду при ревью; отзыв за минуту и отказ при устаревших правах (`organizer-minute.sh`, `organizer-sync-timeout.sh`).
- [Репозитории получат другое соединение, чем проверка сессии; двойная проверка разойдётся во времени или транзакции] → общее соединение фабрики; тест, что `SessionGuard` и репозитории в контейнере работают на одном соединении (одинаковый `pg_backend_pid()`).
- [Ленивость потеряна: OPTIONS и отказы до проверки сессии начнут открывать соединение] → проверка OPTIONS, 401 и 403 служебного маршрута без токена при недоступной БД (неверный `DB_DSN`): ответы как в эталоне.
- [Обёртка транзакций изменит исход при ошибке построения файла] → `organizer-invariants.php`: сбои записи, чтения и БД дают `failed` и `prepare.failed`, без сбоя — `ready`.
- [Изменятся память и время выгрузки 15 000 строк] → потоковое `\PDOStatement` сохраняется; замер времени подготовки и пика памяти до и после на тех же данных, допуск 20%.
- [Команды ролей изменят вывод или коды] → `bin-commands.php` и сравнение stderr и кодов до/после; `make demo` или `infra/login/stand.sh` на существующих томах проходит подготовку ролей.
- [Design `refactor-api-thin-controllers` изменится после этого change] → перед реализацией сверить имена `Transactions::run`/`nested` и `*Repository` с его итоговым design и обновить D2/D3.
- [MODIFIED «Доступ к данным через сервисы приложения» разойдётся с версией после архивации `refactor-api-content-module`] → MODIFIED этого change — итоговый полный текст после content и organizer; при реализации он сверяется с основной спецификацией после архивации content, расхождения переносятся в delta до архивации organizer.
- [Content не переведён к моменту реализации] → требование «нет прямых подключений» не будет выполнено; change ждёт `refactor-api-content-module`.

## Migration Plan

Без изменений схемы и окружения. Порядок выпуска: новый образ API и обработчика `participant-exports` по обычной процедуре выпуска без перерыва (OPS-001). Старый процесс останавливается на границе шага. Задания в очереди и готовые файлы на томе сохраняются, повторная обработка не нужна. Откат — возврат change и пересборка образа: схема та же, задания совместимы.

## Решения Кирилла от 8 декабря 2026 года

Подтверждены для планирования и реализации (не являются ответом заказчика).

- По решению A4 change `harden-db-connections` не трогает прямые подключения. После перевода модуля Organizer (оба контроллера, `staff-role`, `bitrix-staff-link`, `participant-exports`) на `ConnectionFactory` на него начинают действовать ограничения сеанса БД; это проверяется в задачах change.
