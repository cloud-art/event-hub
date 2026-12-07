# Proposal

## Why

Модуль контента (импорт из Битрикса, проекция мероприятий, публичный каталог и статус импорта) остаётся последним, кроме Organizer, модулем, который обходит контейнер сервисов:

- соединение открывают сами `EventProjection` (запасной `new \PDO` в конструкторе), `EventController::catalog/detail/availability`, `ImportStatusController` и `bin/sync.php`;
- SQL записан в контроллере (`ImportStatusController`), в скрипте (`bin/sync.php`: advisory-блокировка, чтение и сброс поколения назначений) и вперемешку с правилами импорта в `EventProjection`;
- транзакция импорта открывается и откатывается вручную (`beginTransaction`/`commit`/`rollBack`);
- окружение (`CONTENT_SOURCE`, `BITRIX_STATUS_TOKEN`, `BITRIX_EXPORT_URL`, `APP_ENV`, `DB_*`) читается через `getenv` в пяти файлах.

Это вторая часть плана D4 (`openspec/changes/complete-delivery-readiness/design.md`), отложенная до завершения Account, Registration и платежей. Объём расширен 7 декабря 2026 года: кроме перевода на контейнер, SQL переносится в репозитории модуля, транзакции — в общую обёртку, `getenv` — в класс конфигурации, по образцу `refactor-api-thin-controllers`. Модуль не меняет места, записи и деньги, но от него зависят каталог, карточка, остаток мест (EVT-002) и минутная свежесть прав организатора (ACL-001, CMS-005).

## What Changes

- **Репозитории модуля.** SQL проекции, импорта, статуса импорта и синхронизации переносится в `EventRepository` (`events`), `ImportReceiptRepository` (`bitrix_import_receipts`) и `OrganizerSourceRepository` (`organizer_source`, `organizer_assignments`, advisory-блокировка `eventhub.bitrix.sync`). Текст запросов, параметры, порядок операций, `ON CONFLICT`, `RETURNING` и `COLLATE "C"` не меняются. Полный инвентарь — в design.
- **Транзакции.** Импорт партии выполняется одной транзакцией, как сейчас, через общую обёртку `App\Infrastructure\Database\Transactions` из `refactor-api-thin-controllers`. Отказ «снимок не новее принятого» откатывает транзакцию без исключения (`Transactions::rollbackWith(false)`) и возвращает `false`. Сеансовая advisory-блокировка берётся вне транзакции на том же соединении, что и импорт, и держится до выхода процесса.
- **Конфигурация.**
  - `App\Content\ContentConfig` — единственное место чтения `CONTENT_SOURCE` во всём API, включая допуск к записи в `RegistrationController`, а также `APP_ENV` для временного источника. Метод `RegistrationConfig::bitrixContent()` из thin-controllers удаляется.
  - Общий для Content и Organizer класс `App\Infrastructure\Bitrix\BitrixConfig` читает `BITRIX_STATUS_TOKEN` и `BITRIX_EXPORT_URL` с прежним значением по умолчанию. `refactor-api-organizer-module` внедряет его в `BitrixOrganizerController`.
  - `DB_*` читает только `ConnectionFactory`.
- **Контроллеры.** `EventController` получает `EventProjection`, `SeatInventory` и `ContentConfig`, `ImportStatusController` — `ImportReceiptRepository` и `BitrixConfig`. SQL и `getenv` в них не остаётся. Зависимости, которые открывают соединение, ленивые: ответы 400 и 403 по-прежнему не обращаются к БД.
- **Проекция.** `EventProjection` сохраняет публичные методы `import`, `published`, `find`, `localize` и константу `EXPORT_BASE`. Конструктор `(\PDO $db, ContentConfig $config)` больше не создаёт подключение сам. Репозитории проекция создаёт на переданном соединении: на нём же она открывает транзакцию импорта. Статический `localize` перестаёт читать окружение: значение `catalogPoster` по умолчанию для источника Битрикс подставляется в `published`/`find`, до локализации. Поэтому ответы каталога, кабинета и организатора не меняются. `LocalEventSource` становится сервисом с `ContentConfig`, `EventBatch::parse` остаётся чистой статической функцией.
- **Синхронизация.** `bin/sync.php` становится командой `eventhub:bitrix-sync`, старый файл — обёрткой `BinScript::run`. Режимы, вывод и коды выхода сохраняются: без аргумента, `--clock`, `--import <поколение>`, `--invalidate <поколение>`; коды 0, 1, 2, 3, а при необработанном исключении 255. От этих кодов зависит `bin/sync.sh`. Файлы `sync.sh` и `sync-loop.php` не меняются: в них нет SQL, соединения и чтения окружения модуля.
- **Тесты.** Тесты, которые создают `new EventProjection($db)`, явно передают конфигурацию: `new EventProjection($db, new ContentConfig())`. Проверки не меняются. `bin-commands.php` дополнительно проверяет коды 2 (занятая блокировка, несовпадение поколения) и `--invalidate`.
- **Документы.** `apps/api/AGENTS.md`, `docs/architecture/overview.md` и комментарий `config/services.yaml` получают новую точку остановки рефакторинга: прямые подключения и SQL вне репозиториев остаются только в модуле Organizer.

Вне объёма:

- формат экспорта Битрикса и правила `EventBatch::parse`;
- периодичность и тайм-ауты `sync.sh`;
- SQL `SeatInventory`, который принадлежит модулю Seats и `refactor-api-thin-controllers`;
- миграции и compose-файлы: `EventProjection::migrate()` и его вызовы к началу этого change удалил `unify-db-migrations`.

## Capabilities

### New Capabilities

### Modified Capabilities
- `api-code-quality`: требование «Доступ к данным через сервисы приложения» распространяется на модуль Content, в списке непереведённого остаётся только Organizer. Добавляется требование о SQL модуля Content в репозиториях с сохранением транзакции импорта, advisory-блокировки и кодов выхода синхронизации. Поведение каталога, карточки, остатка, статуса импорта и синхронизации не меняется.

## Impact

- **Код:** `apps/api/src/Content/`, `apps/api/src/EventController.php`, `apps/api/bin/sync.php` (обёртка), `apps/api/config/services.yaml`. Новый `apps/api/src/Infrastructure/Bitrix/BitrixConfig.php`. `PrepareCommand` переводится на внедрение `EventProjection`. `RegistrationController` и `RegistrationConfig` меняются только в чтении `CONTENT_SOURCE`. В тестах меняется создание проекции, `bin-commands.php` получает новые проверки.
- **Не меняются:** `bin/sync.sh`, `bin/sync-loop.php`, compose-файлы, схема БД, формат ответов API. Вызовы статического `EventProjection::localize` в `AccountEventsController` и `Participants` остаются без изменений.
- **Требования:** CAT-001, CAT-002, CAT-003, EVT-001, EVT-002 (чтение остатка), CMS-004, CMS-005, ACL-001 (сброс поколения назначений), TECH-001, API-001.
- **Зависит от:**
  - `refactor-api-service-foundation` (выполнен).
  - `refactor-api-thin-controllers`: три слоя «контроллер — сервис операции — репозиторий», обёртка `Transactions`, приёмы сверки SQL и трассы операторов, `RegistrationConfig`. Этот change использует обёртку и не создаёт свою.
  - `unify-db-migrations` (его design, D6): идёт раньше. Удаляет `EventProjection::migrate()`, переводит `PrepareCommand`, тесты и compose-файлы стенда (`compose.bitrix-catalog.yaml`, `infra/test/compose.web.yaml`, `infra/test/account-browser.compose.yaml`) на `eventhub:migrate`. Без этого удаление запасного подключения сломает `init` стенда.
- **Предшествует `refactor-api-organizer-module`:** Organizer читает `organizer_source` и `organizer_assignments`, этот change их чтения не переносит. Организатор получает готовый `BitrixConfig`, как допускает его proposal.
- **Граница контента:** контент по-прежнему поступает только из Битрикса (и временного источника в локальном режиме) через импорт. Ни код, ни тесты, ни демонстрационные данные не создают мероприятия в БД Symfony в обход импорта (CMS-004).
- **Открытых продуктовых вопросов нет.**
- **Технические вопросы (решаются при реализации, не меняют поведение):**
  - имена и сигнатуры репозиториев рабочие. Если реализация `refactor-api-thin-controllers` закрепит иные приёмы, этот change следует ей;
  - порядок «`unify-db-migrations` раньше» принят в его design (D6, вопрос 2) и ждёт подтверждения Кирилла;
  - укладывается ли старт ядра в режиме `--clock` в бюджет `timeout 5` при холодном кеше контейнера (см. design, D6).
