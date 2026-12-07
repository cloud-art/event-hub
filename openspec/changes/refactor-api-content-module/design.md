# Design

## Context

- **Маршруты модуля.**
  - `GET /api/v1/events`: каталог с фильтрами `q`, `city`, `from`, `to`, `theme`, `seats`, `sort` и `lang`; ошибки фильтров дают 400 `invalid_filter` до обращения к БД.
  - `GET /api/v1/events/{id}`: карточка; ответы 200, 404 `not_found`, 410 `gone` с `Cache-Control: no-store`, 400 при неверном `lang`.
  - `GET /api/v1/events/{id}/availability`: остаток через `SeatInventory::availability`; ответы 200 `{remaining}` (вне источника Битрикс `remaining: null`), 404 и 410 с `private, no-store`.
  - `GET /internal/bitrix/import-status/{id}`: статус импорта для Битрикса; без верного `Bearer BITRIX_STATUS_TOKEN` ответ 403 до обращения к БД, иначе 200 `{revision}` или `{revision: null}`.
- **Синхронизация.** `bin/sync.sh` каждые 20 секунд вызывает `php bin/sync.php` и различает исходы по кодам выхода. Сначала `--clock` под `timeout -k 2 5`, затем `--import` под `timeout -k 2 25`. При сбое вызывается `--invalidate`. Статусы: `ok`, `busy`, `stale`, `clock-timeout`, `clock-error`, `timeout`, `error`, `*-invalidation-error`. В `prod` цикл ведёт `bin/sync-loop.php`: он ставит границу поколения `workerBoundary()` и запускает `sync.sh once`. Здоровье контейнера определяется по свежести `/tmp/bitrix-sync-last-success`.
- **Поколение назначений.** `--invalidate` сбрасывает `organizer_source.checked_at` по поколению `version|checked_at`. От этого зависит отзыв прав организатора не позднее минуты: ACL-001 и проверка свежести `checked_at > clock_timestamp() - 60 seconds` в модуле Organizer.
- **Проверка сохранения транзакции.** `tests/bitrix-import.sh` проверяет, что после фиксации партии соединение держит блокировку. Для этого тест ищет в `pg_stat_activity` соединение, последний запрос которого — `commit`. Затем `sync.sh once` должен вернуть 2.
- **Вызывающие проекцию.**
  - `PrepareCommand` (`eventhub:prepare`): `import()` временного источника. Миграции к началу этого change применяет `eventhub:migrate` из `unify-db-migrations`.
  - 38 тестов: `new EventProjection($db)`, часто в отдельной схеме `search_path`.
  - `CONTENT_SOURCE` после `refactor-api-thin-controllers` читает и `RegistrationConfig::bitrixContent()` (Registration). Выбор общего класса thin-controllers оставил этому change (его design, D5).
  - `BITRIX_STATUS_TOKEN` читают `ImportStatusController` (Content) и `BitrixOrganizerController` (Organizer). По design `refactor-api-organizer-module` (D4) класс конфигурации общий, и вводит его тот change, что идёт первым, то есть этот.
  - Статический `EventProjection::localize` вызывают `AccountEventsController` (Account) и `Participants` (Organizer).
  - `EventBatch::parse` и `EventProjection::EXPORT_BASE` используются в тестах и в разборе экспорта.
- **Образец.** Модули Account, Registration и платежи уже получают зависимости через контейнер (`apps/api/AGENTS.md`). `refactor-api-thin-controllers` (design D1–D6) вводит три слоя: контроллер, сервис операции и репозиторий `App\<Модуль>\<Предмет>Repository`. Репозиторий содержит только SQL: один метод — один оператор, литералы переносятся побайтно. Транзакции проходят через статическую обёртку `App\Infrastructure\Database\Transactions` (`run`, `rollbackWith`). Сверка SQL — статическая (`sql/compare.sh`) и по трассе операторов PostgreSQL.
- **Порядок changes.** `refactor-api-service-foundation` → `refactor-api-booking-rules` → `refactor-api-thin-controllers` и `unify-db-migrations` (порядок между ними не важен) → этот change → `refactor-api-organizer-module`. `unify-db-migrations` (D6) удаляет `EventProjection::migrate()` и заменяет вызовы `new EventProjection()` без аргумента в compose-файлах стенда и тестов командой `eventhub:migrate`.

## Goals / Non-Goals

**Goals:**

- в модуле Content нет прямых подключений, SQL вне репозиториев, транзакций вне `Transactions` и `getenv` вне `ContentConfig` и `BitrixConfig`;
- ответы четырёх маршрутов, результат импорта в БД, вывод и коды выхода синхронизации совпадают побайтно до и после;
- поведение `sync.sh` и минутный отзыв прав организатора не меняются.

**Non-Goals:**

- изменение формата экспорта Битрикса, `EventBatch::parse`, периодичности и тайм-аутов импорта, SQL проекции;
- перенос SQL `SeatInventory` (модуль Seats, `refactor-api-thin-controllers`) и чтений модуля Organizer (`refactor-api-organizer-module`);
- миграции и compose-файлы: `migrate()` к началу этого change удалён (`unify-db-migrations`).

## Инвентарь SQL

Номера в таблице используются в tasks и при сравнении SQL до и после. «Текст сохраняется» означает: та же строка запроса, те же плейсхолдеры, тот же порядок параметров. Построение динамической части `published` переносится вместе с запросом и не меняется.

| № | Файл, место | Запрос | Куда | Метод (рабочее имя) |
| --- | --- | --- | --- | --- |
| S1 | `EventProjection::import`, пустой снимок без номера | `UPDATE organizer_source SET checked_at=NULL WHERE singleton AND version<?` с параметром `EXPORT_BASE` | `OrganizerSourceRepository` | `resetUnnumbered(int $base): bool` (rowCount > 0) |
| S2 | `EventProjection::import`, пустой снимок с номером | `UPDATE organizer_source SET version=?,checked_at=NULL WHERE singleton AND version<?` | `OrganizerSourceRepository` | `acceptEmpty(int $version): bool` |
| S3 | `EventProjection::import`, полный снимок | `UPDATE organizer_source SET version=?,checked_at=? WHERE singleton AND version<?` | `OrganizerSourceRepository` | `accept(int $version, string $checkedAt): bool` |
| S4 | `EventProjection::import` (две ветки) | `DELETE FROM organizer_assignments` | `OrganizerSourceRepository` | `clearAssignments(): void` |
| S5 | `EventProjection::import` (две ветки) | `INSERT INTO organizer_assignments VALUES (?,?)` | `OrganizerSourceRepository` | `assign(string $eventId, ?string $organizerId): void` |
| S6 | `EventProjection::import` | `INSERT INTO bitrix_import_receipts VALUES (?,?) ON CONFLICT(event_id) DO UPDATE SET revision=excluded.revision WHERE bitrix_import_receipts.revision<>excluded.revision` | `ImportReceiptRepository` | `record(string $eventId, string $revision): void` |
| S7 | `EventProjection::import`, снятие публикации | `UPDATE events SET withdrawn=published OR withdrawn, published=false WHERE id=? RETURNING id` | `EventRepository` | `withdraw(string $id): bool` |
| S8 | `EventProjection::import` | `INSERT INTO events (id, published, content, stream_url) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET … withdrawn = NOT excluded.published AND (events.published OR events.withdrawn)` | `EventRepository` | `upsert(string $id, bool $published, string $contentJson, ?string $stream): void`; параметр `published` по-прежнему передаётся строкой `'true'`/`'false'` |
| S9 | `EventProjection::published` | `SELECT content FROM events WHERE <условия> ORDER BY (content->>'startsAt')::timestamptz, id COLLATE "C"`: фильтры `q` (с `translations.en` при `lang=en`), `city`/online, `from`/`to` по местной дате, `theme`, `seats` с `SeatInventory::HALL_BALANCE_SQL` или `FALSE` | `EventRepository` | `published(array $filters, string $lang, bool $bitrixSource): list<string>` (JSON-строки) |
| S10 | `EventProjection::find` | `SELECT CASE WHEN published THEN content ELSE '"gone"'::jsonb END FROM events WHERE (published OR withdrawn) AND id = ?` | `EventRepository` | `find(string $id): ?string` (JSON-строка) |
| S11 | `EventProjection::import` | `beginTransaction` / `commit` / `rollBack` | `Transactions::run` / `rollbackWith` (D2) | — |
| S12 | `ImportStatusController::read` | `SELECT revision FROM bitrix_import_receipts WHERE event_id=?` | `ImportReceiptRepository` | `revision(string $eventId): ?string` |
| S13 | `bin/sync.php`, `--invalidate` и обработка ошибки | `UPDATE organizer_source SET checked_at=NULL WHERE singleton AND version=? AND checked_at=NULLIF(?, '')::timestamptz` | `OrganizerSourceRepository` | `invalidate(string $version, string $previous): void` |
| S14 | `bin/sync.php` | `SELECT pg_try_advisory_lock(hashtextextended('eventhub.bitrix.sync', 0))` | `OrganizerSourceRepository` | `tryLockSync(): bool` (сеансовая, без снятия) |
| S15 | `bin/sync.php` | `SELECT version, checked_at, clock_timestamp() FROM organizer_source WHERE singleton` | `OrganizerSourceRepository` | `generation(): ?array{0:string,1:?string,2:string}` (`PDO::FETCH_NUM`, как сейчас) |

Чтения других модулей на тех же таблицах не переносятся:

- `SeatInventory::availability` и `HALL_BALANCE_SQL` (Seats);
- `organizer_source` и `organizer_assignments` в `OrganizerController`, `Participants` и `RegistrationCancellationController`;
- `events` в `AccountEventsController`.

Окружение модуля:

| Где сейчас | Переменная | После |
| --- | --- | --- |
| `EventProjection::localize`, `published`; `EventController::availability`; `bin/sync.php` | `CONTENT_SOURCE` (`bitrix`) | `ContentConfig::bitrixSource(): bool` |
| `LocalEventSource::read` | `APP_ENV`, `CONTENT_SOURCE` (`local` + `mock`) | `ContentConfig::localSource(): bool` |
| `RegistrationConfig::bitrixContent()` (после thin-controllers) | `CONTENT_SOURCE` | `ContentConfig::bitrixSource()`, метод `RegistrationConfig` удаляется (D10) |
| `ImportStatusController::read`; позже `BitrixOrganizerController` | `BITRIX_STATUS_TOKEN` | `BitrixConfig::statusToken(): string` (D10) |
| `bin/sync.php` | `BITRIX_EXPORT_URL` | `BitrixConfig::exportUrl(): string`, по умолчанию `http://export:8090/events` |
| `EventProjection::__construct`, `EventController`, `ImportStatusController`, `bin/sync.php` | `DB_DSN`, `DB_USER`, `DB_PASSWORD` | только `ConnectionFactory` |

Как `AccountConfig` и `GatewayConfig`, оба класса читают значение при каждом обращении: тесты задают окружение через `putenv` после сборки контейнера. Пустое значение и значения по умолчанию разбираются как раньше: `?:` у `BITRIX_EXPORT_URL`, пустой токен — отказ 403.

## Decisions

### D1. Репозитории и сервис операции по образцу `refactor-api-thin-controllers`

Три репозитория `App\Content\<Предмет>Repository` по таблицам, которыми владеет импорт контента. Каждый принимает `\PDO` в конструкторе и содержит только SQL: один метод — один оператор, для S9 — одна собираемая строка. Метод возвращает строку, скаляр или признак затронутых строк. Литералы переносятся побайтно, по правилам сверки thin-controllers (D1, D6 его design).

`EventProjection` — сервис операции импорта и чтения каталога. В нём остаются правила:

- выбор ветки снимка: пустой без номера, пустой с номером, полный;
- проверка единой версии назначений;
- порядок записи квитанции, снятия, upsert и назначения;
- локализация и подстановка `catalogPoster`.

Advisory-блокировка синхронизации хранится в `OrganizerSourceRepository`: она защищает поколение назначений и импорт, а не отдельную сущность.

Имена `EventRepository`, `ImportReceiptRepository`, `OrganizerSourceRepository` и сигнатуры методов из инвентаря — рабочие. Если реализация thin-controllers закрепит иные приёмы, например возврат итератора вместо списка, этот change следует ей. Инвентарь SQL от этого не меняется.

*Альтернатива:* считать `EventProjection` репозиторием и перенести только SQL контроллера и скрипта. Отклонена: в одном классе остались бы правила импорта, локализация и SQL. Образец thin-controllers прямо отклоняет такой вариант.

### D2. Соединение проекции и транзакция импорта

`EventProjection(\PDO $db, ContentConfig $config)` создаёт свои три репозитория на переданном соединении и открывает транзакцию импорта через `Transactions::run($db, …)` на нём же. Так в thin-controllers (D2) устроены сервисы, которые обязаны работать в транзакции своего соединения: `new SeatInventory($db)` в `FreeRegistration`. Обёртка статическая и принадлежит соединению: репозитории на другом соединении оказались бы вне транзакции.

В контейнере `$db` — общее соединение `ConnectionFactory::connection()`. Команда синхронизации получает `OrganizerSourceRepository` из контейнера на том же соединении (D3). Тесты создают проекцию как раньше, только явно передают конфигурацию: `new EventProjection($db, new ContentConfig())`.

Импорт S1–S8 выполняется в одном `Transactions::run`:

- ветки S1–S3 при `rowCount() = 0` сейчас выполняют `rollBack(); return false`. С обёрткой это `return Transactions::rollbackWith(false)`: `ROLLBACK` без исключения;
- успех — `return true` из замыкания, обёртка выполняет `COMMIT`. После фиксации на соединении нет других запросов, последним запросом остаётся `COMMIT`. На это опирается `bitrix-import.sh`;
- исключение — откат, если транзакция активна, и выброс того же исключения. После отказа соединение не в транзакции, и команда следом выполняет S13 в автокоммите, как сейчас;
- вызов внутри открытой транзакции, как и раньше, — `PDOException` от `beginTransaction`. `Transactions::run` не создаёт `SAVEPOINT`, а `nested` импорт не использует: вложенного вызова нет ни в коде, ни в тестах (thin-controllers, D3).

*Альтернатива:* внедрять в `EventProjection` репозитории из контейнера. Отклонена: тест в отдельной схеме `search_path` должен собрать проекцию на своём соединении. Если транзакция открыта на одном соединении, а репозитории работают на другом, атомарность импорта молча теряется.

### D3. Advisory-блокировка: сеансовая, на соединении импорта, без снятия

Команда синхронизации получает из контейнера `OrganizerSourceRepository` и `EventProjection`, оба на общем соединении процесса. S14 и транзакция импорта выполняются на одном сеансе. Блокировка берётся вне транзакции до чтения поколения (S15) и источника. Она охватывает HTTP-чтение экспорта до 15 секунд и импорт и снимается при завершении процесса, как сейчас. Явного `pg_advisory_unlock` нет.

- `--invalidate` блокировку не берёт: сброс выполняется после тайм-аута или сбоя, когда процесс, державший блокировку, уже завершён.
- `--clock` берёт блокировку только для того, чтобы сообщить `busy` (код 2), и выходит.
- `ConnectionFactory::reset()` в команде не вызывается: потеря соединения означает потерю блокировки и завершает запуск ошибкой, как сейчас.

### D4. Команда `eventhub:bitrix-sync` с прежним контрактом выхода

`bin/sync.php` становится обёрткой `BinScript::run('eventhub:bitrix-sync', <параметры>)`. Обёртка сама переводит прежние позиционные аргументы (`--clock`, `--import <g>`, `--invalidate <g>`) в параметры команды. Вызов `require "bin/sync.php"` из `bitrix-import.sh` продолжает работать: `BinScript::run` возвращает управление при коде 0. Соединение и блокировка живут до функций завершения процесса.

| Режим | Условие | stdout | stderr | Код |
| --- | --- | --- | --- | --- |
| любой | `CONTENT_SOURCE` ≠ `bitrix` | — | `Ошибка синхронизации: соединение с PostgreSQL (LogicException).` | 1 |
| любой | БД недоступна | — | `Ошибка синхронизации: соединение с PostgreSQL (<класс>).` | 1 |
| `--invalidate <v\|p>` | сброс выполнен или строка не совпала | — | — | 0 |
| `--clock`, `--import`, без аргумента | блокировка занята | — | — | 2 |
| `--clock` | — | `<version>\|<checked_at>\|<now>` без перевода строки | — | 0 |
| `--import <v\|p\|t>` | поколение не совпало с прочитанным | — | — | 2 |
| `--import`, без аргумента | экспорт недоступен, партия некорректна, ошибка записи | — | `Ошибка синхронизации: <этап> (<класс>).`, поколение сброшено S13 | 1 |
| `--import`, без аргумента | снимок не новее принятого (`import` вернул `false`) | — | `Снимок не новее принятого поколения.` | 3 |
| `--import`, без аргумента | успех | `Импортировано мероприятий: N` и перевод строки | — | 0 |
| обработка ошибки | сброс поколения S13 сам завершился исключением | — | необработанное исключение | 255 |

Сохраняются названия этапов (`соединение с PostgreSQL`, `проверка поколения`, `чтение источника`, `проверка партии`, `запись партии`), таймаут чтения экспорта 15 секунд без перехода по редиректам, файлы `/tmp/bitrix-sync-generation` (атомарная запись через `tempnam` и `rename`) и `/tmp/bitrix-sync-last-success`. Вывод — `OutputInterface::OUTPUT_RAW`, `--clock` без `writeln`, ошибки — `Stderr::of($output)`.

Единственное допустимое расхождение — имя класса в диагностике при недоступной БД. Было `PDOException`, стало `App\Infrastructure\Database\ConnectionUnavailable` из фабрики. Код выхода и статус `sync.sh` прежние, параметры подключения не раскрываются ни до, ни после. Расхождение записывается в эталон.

*Альтернатива:* переписать `sync.sh` в цикл на PHP или `LoopCommand`. Отклонена: меняет статусы, на которые ссылаются протоколы CMS-005, и поведение при недоступной БД. `LoopCommand` ждёт БД, а `sync.sh` пишет `clock-error` каждые 20 секунд. Поэтому `sync.sh` и `sync-loop.php` не меняются.

### D5. Контроллеры получают ленивые зависимости

- `EventController(EventProjection $events, SeatInventory $seats, ContentConfig $config)`.
- `ImportStatusController(ImportReceiptRepository $receipts, BitrixConfig $bitrix)`.

`EventProjection`, `SeatInventory` и `ImportReceiptRepository` объявляются `lazy` в `services.yaml`, как сервисы Registration. Ответ 400 `invalid_filter` каталога и карточки и 403 статуса импорта не открывают соединение и не зависят от доступности БД, как сейчас. `EventController` больше не создаёт `EventProjection` на каждый вызов.

### D6. Время старта команды в режиме `--clock`

`--clock` выполняется под `timeout -k 2 5` каждые 20 секунд, и теперь он загружает ядро. Ядро собирается с `debug=false`. Кеш контейнера в образе заранее не прогревается: первый запуск после выпуска компилирует контейнер. Порядок:

1. замерить время `--clock` до и после: 20 запусков с прогретым кешем и первый запуск с удалённым `var/cache`;
2. если худшее время после переноса не превышает 1 секунды, оставить команду;
3. если холодный старт превышает 1 секунду, а прогретый укладывается, добавить прогрев кеша при старте контейнера `sync` до первого `sync.sh`. Прогрев описывается в design и проверяется на стенде; `sync.sh` и статусы не меняются;
4. если и прогретый старт превышает 1 секунду, `--clock` и `--invalidate` остаются лёгким скриптом. Он получает `ConnectionFactory`, `OrganizerSourceRepository`, `ContentConfig` и `BitrixConfig` без полного ядра, без SQL и `getenv` в теле скрипта. Это исключение записывается в спецификацию и `apps/api/AGENTS.md`.

### D7. Миграции вне объёма: `unify-db-migrations` идёт раньше

`unify-db-migrations` (его design, D6) выполняется до этого change. Он удаляет `EventProjection::migrate()`, переводит `PrepareCommand`, тесты и compose-файлы стенда (`compose.bitrix-catalog.yaml`, `infra/test/compose.web.yaml`, `infra/test/account-browser.compose.yaml`) на `eventhub:migrate`. Поэтому этот change:

- не содержит `migrate()`, `SAVEPOINT eventhub_local_migrate` и исключений для них в требовании о SQL;
- не меняет compose-файлы и вызовы миграций в тестах;
- удаляет из конструктора `EventProjection` запасное подключение. Вызовов без аргумента после `unify-db-migrations` не остаётся, и стенд `init` не ломается.

Если `unify-db-migrations` не выполнен, работа по этому change не начинается. Альтернатива из его D6 (временно передавать соединение в compose-командах) отклонена там же как лишняя работа.

### D8. `localize` без окружения, ответы без изменений

Сейчас `EventProjection::localize` подставляет `catalogPoster: null` при `CONTENT_SOURCE=bitrix`. Подстановка переносится в `published` и `find`, где известен `ContentConfig`. Она выполняется до вызова `localize`, поэтому порядок ключей JSON не меняется: ключ добавляется в конец до удаления `translations` и до `filterValues`/`fallbackFields`. Статическая сигнатура `localize(array $event, string $lang)` сохраняется: её вызывают Account и Organizer.

Для них ответ не меняется:

- `AccountEventsController` отбирает ключи без `catalogPoster`;
- `Participants` берёт `array_intersect_key($localized, $summary)`, а в сводке нет ключа, который бы подставился.

### D9. Тесты создают проекцию с явной конфигурацией

Производственный код получает `EventProjection` только из контейнера: `EventController`, команда синхронизации, `PrepareCommand` вместе с `LocalEventSource`. Тесты работают на своём соединении, часто в отдельной схеме `search_path`. В них `new EventProjection($db)` механически заменяется на `new EventProjection($db, new ContentConfig())`. Проверки не меняются и не ослабляются. Помощника и конструктора с необязательными аргументами нет: запасной путь создания зависимостей не возвращается.

### D10. Общие классы конфигурации `ContentConfig` и `BitrixConfig`

- `App\Content\ContentConfig` — единственное место чтения `CONTENT_SOURCE` во всём API: `bitrixSource()` (`=== 'bitrix'`) и `localSource()` (`APP_ENV === 'local' && CONTENT_SOURCE === 'mock'`). thin-controllers (D5) оставил выбор общего класса этому change. Поэтому `RegistrationController` переходит с `RegistrationConfig::bitrixContent()` на `ContentConfig::bitrixSource()`, а метод `RegistrationConfig` удаляется. Требование thin-controllers «окружение в Account, Registration, Seats только в их классах конфигурации» не нарушается: `ContentConfig` лежит в `src/Content`, и Registration сам `getenv` не вызывает.
- `App\Infrastructure\Bitrix\BitrixConfig` — параметры интеграции с Битриксом, общие для модулей: `statusToken()` (`BITRIX_STATUS_TOKEN`; служебные маршруты статуса импорта и организатора) и `exportUrl()` (`BITRIX_EXPORT_URL`, по умолчанию `http://export:8090/events`). Класс лежит в `Infrastructure`, а не в `Content`, потому что его использует и Organizer. `refactor-api-organizer-module` (D4) внедряет его в `BitrixOrganizerController` и сам класс не создаёт.

*Альтернатива:* держать токен в `ContentConfig`, чтобы Organizer зависел от `App\Content`. Отклонена: служебный токен Битрикса не относится к контенту, и зависимость Organizer от модуля Content была бы случайной.

## Risks / Trade-offs

- [Импорт и блокировка окажутся на разных соединениях, блокировка перестанет защищать импорт] → оба сервиса получают общий `PDO` контейнера (D3). Проверяют `bitrix-import.sh` (фиксация и удержание блокировки, затем `busy`) и тест кода 2 в `bin-commands.php`.
- [Обёртка выполнит лишний запрос после `COMMIT` или откатит по-другому] → D2. Трасса операторов PostgreSQL (`log_statement=all`, приём из D6 thin-controllers) для импорта, отказа «не новее» и сбоя записи до и после переноса совпадает побайтно.
- [Ложные `clock-timeout` из-за старта ядра] → D6, замер до и после, прогрев или лёгкий скрипт.
- [Изменение порядка ключей JSON каталога] → D8. Эталон ответов сравнивается побайтно, а не как JSON.
- [Тест или compose-команда опирались на неявное подключение `new EventProjection()`] → предусловие `unify-db-migrations` (D7). После замены поиск `new EventProjection(` в `src/`, `tests/`, `infra/` и compose-файлах находит только вызовы с двумя аргументами.
- [Расхождение приёмов с `refactor-api-thin-controllers`] → D1: этот change следует его реализации, инвентарь SQL от этого не меняется.
- [Перевод `RegistrationController` на `ContentConfig` изменит допуск к записи] → D10. Тесты Registration с `CONTENT_SOURCE` (`registration-api.php`, `registration-flags.php`) и сценарий thin-controllers «Без `CONTENT_SOURCE=bitrix` допуск и запись отвечают 403» проходят без изменений.
- [Рефакторинг остановлен до или после этого change] → точка остановки фиксируется в `apps/api/AGENTS.md`, `docs/architecture/overview.md` и комментарии `services.yaml`. Если change не выполнен, Content остаётся в списке непереведённого, а дельта `api-code-quality` не архивируется.

## Migration Plan

Схема БД, окружение, compose-файлы, `sync.sh` и `sync-loop.php` не меняются. Для прогрева кеша по D6 меняется команда запуска `sync` в compose, только если без неё бюджет не выполняется. После выпуска первый цикл `sync.sh` выполняет новая команда; принятое поколение и квитанции на томе совместимы. Откат — возврат change. Данные совместимы в обе стороны, потому что SQL не меняется.

## Решения Кирилла от 8 декабря 2026 года

Подтверждены для планирования и реализации (не являются ответом заказчика).

- По решению A4 change `harden-db-connections` не трогает прямые подключения. После перевода модуля Content (`EventProjection`, `ImportStatusController`, `EventController`, `bitrix-sync`) на `ConnectionFactory` на него начинают действовать ограничения сеанса БД; это проверяется в задачах change.
