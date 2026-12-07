# Tasks

Предусловия:
- выполнены `refactor-api-thin-controllers` (репозитории, `Transactions::run`/`nested`) и `refactor-api-content-module` (общий `BitrixConfig`, перевод Content; он, в свою очередь, после `unify-db-migrations`);
- имена в design.md D2–D4 сверены с итоговыми design этих changes;
- `refactor-api-content-module` архивирован, а MODIFIED «Доступ к данным через сервисы приложения» в `specs/api-code-quality/spec.md` сверен с версией основной спецификации после его архивации (расхождения перенесены в delta);
- `make test` зелёный.

Правило задач: тесты меняются только в способе создания объектов (заглушка `SessionGuard`, новые классы вместо `Participants`); предикаты утверждений дословно прежние.

## 0. Эталон до правок

- [ ] 0.1 Снять эталон ответов кабинета организатора и служебного маршрута Битрикса на изолированной тестовой БД (design.md D7) в каталог `baseline/before/` этого change, со сценарием запуска. Состав:
  - свой организатор: `navigation`, `events` (ru/en), список, поиск, `offset=100`, `includeCancelled`, создание задания 202, статус, файл 200 с заголовками и байтами;
  - неверные фильтры: 400;
  - чужой организатор и сотрудник без назначения: 403 и `*.denied`;
  - чужое задание: 404;
  - неготовый файл: 409;
  - администратор;
  - устаревший `checked_at`;
  - без сессии: 401;
  - OPTIONS с разрешённым и чужим Origin;
  - `/internal/bitrix/organizer/{id}`: 403 без токена, 403 неизвестный пользователь, 200;
  - выборки `participant_audit` и `participant_exports` после сценария.

  Проверка: повторный прогон той же ревизии совпадает с `before/` побайтно (`diff -r` пуст).
- [ ] 0.2 Снять эталон скриптов: stderr, stdout и коды выхода `bin/staff-role.php` и `bin/bitrix-staff-link.php` для неверных аргументов, несуществующего аккаунта, успеха и повтора; `bin/participant-exports.php --once` на пустой и непустой очереди. Замерить время подготовки и пик памяти выгрузки на 15 000 строк. Проверка: результаты записаны в `baseline/before/`.
- [ ] 0.3 Подготовить инвентарь SQL: `sql/sql-fragments.php` и `sql/compare.sh` по образцу платёжного change (design.md D6) с перечнем файлов модуля и соответствиями «старый файл → новый файл»; база — ревизия до правок. Проверка: запуск на неизменённом дереве даёт совпадение наборов.

## 1. Репозитории и обёртка транзакций

- [ ] 1.1 Создать репозитории модуля (design.md D2) и перенести в них SQL из `OrganizerController`, `BitrixOrganizerController`, `Participants`, `bin/staff-role.php`, `bin/bitrix-staff-link.php` без изменения текста, параметров и типов результата (`rows` — `\PDOStatement`). Объявить репозитории, которые получают контроллеры, `lazy: true` в `config/services.yaml`. Проверка: `sql/result.txt` — отсортированные наборы фрагментов до и после совпадают побайтно, кроме управляющих команд транзакции, перечисленных явно; `make quality` зелёный.
- [ ] 1.2 Перенести построение CSV и подготовку выгрузки из `Participants` в `ParticipantExportPreparer` (design.md D2): внешний уровень — `Transactions::run`, построение файла — `Transactions::nested($db, 'prepare_export', ...)` с перехватом ошибки и записью `failed` (D3). Удалить класс `Participants`. Проверка:
  - `organizer-invariants.php` зелёный с прежними утверждениями: сбои записи, чтения и БД дают `failed` и `prepare.failed`, без сбоя — `ready`; повторная проверка прав даёт `denied`;
  - в `src/Organizer` нет `beginTransaction`, `commit`, `rollBack`, литералов `SAVEPOINT`;
  - трасса команд БД подготовки выгрузки (журнал PostgreSQL или подмена PDO в тесте) совпадает с прежней: `BEGIN`, `SAVEPOINT prepare_export`, при ошибке `ROLLBACK TO SAVEPOINT prepare_export`, `COMMIT`;
  - `organizer.php` зелёный на стенде с Битриксом.

## 2. Контроллеры и удаление фасада

- [ ] 2.1 Внедрить `SessionGuard` и репозитории в `OrganizerController` (design.md D1), удалить `src/Account/VerifiedSession.php`. В `tests/organizer-invariants.php` заменить заглушку фасада заглушкой `SessionGuard`. Убрать упоминания фасада из докблоков `SessionGuard`, `AccountConfig` и комментария `services.yaml`. Проверка:
  - эталон ответов кабинета организатора: `baseline/after/` совпадает с `before/` (`diff -r` пуст), включая отказы чужому организатору и сотруднику (403/404) и записи журнала;
  - тест (или проверка в `organizer-invariants.php`) подтверждает, что `SessionGuard` и репозитории в контейнере используют одно соединение (одинаковый `pg_backend_pid()`);
  - `grep -rn "VerifiedSession" apps/api/src apps/api/bin apps/api/tests apps/api/config` пуст.
- [ ] 2.2 Внедрить общий `App\Infrastructure\Bitrix\BitrixConfig` (из `refactor-api-content-module`, design.md D4) и репозиторий в `BitrixOrganizerController`; свой класс конфигурации не создавать. Проверка:
  - эталон служебного маршрута совпадает (403 без токена, 403 неизвестный пользователь, 200 `accountId`);
  - ответ по-прежнему содержит только `accountId`;
  - `grep -rn "getenv" apps/api/src/Organizer` пуст.
- [ ] 2.3 Проверить, что ленивость сохранена: при неверном `DB_DSN` OPTIONS и запрос без сессии к кабинету организатора, а также запрос без токена к служебному маршруту отвечают как в эталоне. Проверка: протокол кодов до/после совпадает; в журнале PostgreSQL нет подключений от этих запросов (или проверка через неверный DSN без ошибки подключения).

## 3. Команды Console

- [ ] 3.1 Создать команды `eventhub:staff-role` и `eventhub:bitrix-staff-link` с прежней проверкой аргументов, подсказками, сообщениями и кодами выхода (design.md D5). Превратить `bin/staff-role.php` и `bin/bitrix-staff-link.php` в обёртки `BinScript::run`. Проверка:
  - `bin-commands.php` зелёный;
  - stderr и коды выхода совпадают с эталоном 0.2: 2 — неверные аргументы, 1 — привязка не изменена, 0 — успех и повтор, ненулевой — несуществующий аккаунт у `staff-role`;
  - `infra/login/stand.sh` (или `make demo`) на существующих томах проходит подготовку ролей и привязки Битрикса.
- [ ] 3.2 Создать команду `eventhub:participant-exports` на `LoopCommand` с `--once` (design.md D5). Превратить `bin/participant-exports.php` в обёртку. Подготовка выгрузки создаётся на соединении шага. Проверка:
  - `bin-commands.php`: `--once` на пустой очереди даёт код 0;
  - `organizer-bitrix.sh`: 15 000 строк с отменами, 14 999 без них, отказ на 15 001;
  - BOM, `;`, колонки и даты совпадают побайтно с эталонным файлом на тех же данных;
  - время и пик памяти не хуже эталона более чем на 20%;
  - сервис `participant-exports` в `compose.bitrix-catalog.yaml` стартует без изменения compose-файлов;
  - при остановленной БД обработчик пишет одну строку причины и продолжает работу после восстановления.

## 4. Права и отсутствие прямых подключений

- [ ] 4.1 Проверить отзыв и свежесть прав на стенде с Битриксом. После отзыва назначения в Битриксе список, готовый CSV и создание выгрузки не позднее минуты дают 403, а администратор сохраняет доступ. При остановленном `export` доступ закрывается и возвращается после восстановления. Проверка: `organizer-minute.sh` и `organizer-sync-timeout.sh` проходят, время до отказа записано и не больше минуты.
- [ ] 4.2 Проверить отсутствие прямых подключений и фасада во всём API. Проверка:
  - `grep -rnE "new \\\\?PDO\b" apps/api/src apps/api/bin` находит только `ConnectionFactory`;
  - `grep -rn "VerifiedSession::handle" apps/api` пуст (кроме `var/cache`, который удаляется);
  - в `src/Organizer` и скриптах модуля нет `getenv`.

## 5. Итоговые проверки и документы

- [ ] 5.1 Полный прогон. Проверка: `make quality` и `make test` зелёные; повторный `sql/compare.sh` совпадает; `baseline/after/` совпадает с `before/`.
- [ ] 5.2 Обновить `apps/api/AGENTS.md`:
  - описать модуль Organizer как переведённый (репозитории, команды, обёртки);
  - удалить раздел о переходном фасаде и список непереведённого кода;
  - зафиксировать, что рефакторинг API завершён и прямых подключений нет.

  Обновить `docs/architecture/overview.md` (абзац о модулях Symfony): рефакторинг `refactor-api-*` завершён, переходного фасада нет. Обновить комментарий `config/services.yaml` о непереведённых контроллерах. Проверка: `grep -n "VerifiedSession\|не переведены\|refactor-api-organizer-module.*отложен" apps/api/AGENTS.md docs/architecture/overview.md apps/api/config/services.yaml` пуст; `openspec validate refactor-api-organizer-module --strict` успешен.

## 6. Решения от 8 декабря 2026 года

- [ ] 6.1 Если `harden-db-connections` уже выполнен: проверить, что на соединения модуля действуют ограничения сеанса. Проверка: `SHOW statement_timeout`, `SHOW lock_timeout` и `application_name` в `pg_stat_activity` для HTTP-запроса и фонового процесса модуля совпадают с design `harden-db-connections`; длинные операции модуля (импорт, выгрузка участников) укладываются в ограничения на максимальном объёме.
