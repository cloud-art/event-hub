# Протокол: тестовый раннер и CI (задачи 2.1–2.8)

Рабочее дерево поверх `20ffc2e`, 7 декабря 2026 года. Команды, метки и окружение описаны в
[docs/operations/tests.md](../../../docs/operations/tests.md); манифест —
[apps/api/tests/manifest.yaml](../../../apps/api/tests/manifest.yaml).

## 2.4. Падение `registration-api.php` на итоговом подсчёте строк

Причина — дефект теста, а не кода. До `a6b0593` (6 декабря 2026 года, 18:23) итоговый цикл
ожидал по 4 строки в `registration_groups`, `registrations` и `registration_confirmations`.
Перед подсчётом тест переносит начало мероприятия (`startsAt` → 2001 год), и импорт штатно ставит
в ту же таблицу `registration_confirmations` четыре письма об изменении (`event-change`,
требование REG-003). Поэтому в таблице 8 строк, а утверждение `=== 4` падало. Ревизия `3e6def7`
(6 декабря, 17:21), на которой воспроизводили падение в clean-api-code-quality 2.2, ещё содержала
старый цикл.

Воспроизведение: версия теста из `3e6def7` на текущем коде в тестовом окружении падает в строке 160
на `registration_confirmations`. Исправление `a6b0593` не ослабляет проверку, а делает её строже:
письма считаются по видам (`['confirmation' => 4]` до переноса и `['confirmation' => 4, 'event-change' => 4]`
после), повторы команд не добавляют писем, а таблицы групп, записей и мест по-прежнему сверяются
с 4 и 13 строками. Код продукта не менялся.

Отдельно: без `CONTENT_SOURCE=bitrix` тест падает раньше, на строке 58: контроллер отвечает 403
до проверки ключа. Это требование окружения, оно записано в манифесте (`vars`).

Проверка: три прогона подряд, каждый на новой пустой БД, через адаптер:
`EVENTHUB_TEST_FILTER=registration-api make test-ci` — три раза `OK (1 test, 1 assertion)`.

## 2.5. Команды `bin`

Тест [bin-commands.php](../../../apps/api/tests/bin-commands.php) (метки `db`, `export-fixture`, `ci`)
запускает команды отдельными процессами на пустой БД с ожидаемыми и ошибочными входами.

| Команда | Где проверена | Ожидаемые / ошибочные входы |
| --- | --- | --- |
| `prod-migrate.php` | `bin-commands.php` | пустая БД, повтор; изменённая применённая миграция — отказ |
| `sync.php` | `bin-commands.php`, `organizer-sync-timeout.sh` | импорт экспорта, `--clock`, устаревший снимок (код 3); без `CONTENT_SOURCE=bitrix`, недоступный источник — код 1 без изменения партии |
| `sync.sh` | `organizer-sync-timeout.sh`, окружение `web` | `once`, обе границы таймаута |
| `prepare.php` | `bin-commands.php` | локальный временный источник; не локальный режим — отказ |
| `staff-role.php` | `bin-commands.php` | выдача, повтор, отзыв; неверные аргументы, несуществующий аккаунт |
| `bitrix-staff-link.php` | `bin-commands.php` | неверные аргументы (код 2), несуществующий аккаунт (код 1). Успешная привязка проверяется на стенде с Битриксом |
| `resolve-registration-owner.php` | `bin-commands.php`, `account-events.php` | неверные аргументы, отсутствующая запись; разрешение спорной записи |
| `audit-account-collisions.sql` | `account-events.php` | — |
| `payment-review.php` | `bin-commands.php`, `payment-review-reasons.php` | аргументы, пустой список, отключённые уведомления; письма по причинам (метка `doubles`) |
| `historical-payment-review.php` | `bin-commands.php`, `historical-payment-review.php` | аргументы, обязательные адрес и секрет шлюза; логика обследования |
| `participant-exports.php` | `bin-commands.php` | `--once` на пустой очереди. Цикл с Битриксом — `organizer-minute.sh` (метка `bitrix`) |
| `registration-flags.php` | `bin-commands.php`, `audit-registration-flags.php` | `--once` при недоступном Unleash — код 1, снимок сохранён |
| `payment-reconciliation.php`, `payment-refunds.php` | `bin-commands.php`, `payment-reconciliation.php`, `refund-mail-worker.php` | без `GATEWAY_SECRET` не стартуют; `refund-mail-worker.php` запускает `payment-refunds.php` с ошибкой и восстановлением SMTP (метка `doubles`) |
| `worker-boundary.php` | `bin-commands.php` | `version`, неизвестное действие, `ready` без обработчика. Смена поколения в `APP_ENV=prod` — `infra/prod/tests/test_release_workers.py` |
| `start.sh` | `bin-commands.php`, окружение `web` | временный источник вне локального режима — отказ; запуск API для браузерных сценариев |

Без отдельного теста в манифесте, с причиной:

- `account-mail.php`, `confirmations.php`, `payment-notifications.php`, `sync-loop.php` — бесконечные циклы
  без входных аргументов. Их тело — вызов сервисов, проверенных тестами `accounts.php`,
  `confirmation-delivery.php`, `event-change-mail.php`, `payment-notifications.php`; цикл
  `sync-loop.php` и обработчики в `APP_ENV=prod` проверяются `infra/prod/tests/release-acceptance.py`.
- `check.php` — проверка готовности стенда: обращается к `source`, `api:8080` и `web:3000` по фиксированным
  именам. Выполняется `make up`/`make check` для локального каталога; в тестовом проекте этих имён нет.

## 2.1–2.2, 2.7. Раннер, манифест, CI

| Проверка | Результат |
| --- | --- |
| `make test` (локально, `db`, `export-fixture`, `doubles`, `chaos`, `web`) | код 0: 53 теста, 42 прошли, 11 пропущены с причиной, 0 упали; 140 с на собранных образах |
| Браузерные сценарии `EVENTHUB_TEST_FILTER=web/ make test` | `OK (2 tests)`; без `PRINT_DATE` подборка падает на ожидаемом списке |
| `make test` рядом с контейнерами `eventhub-login-bx-catalog` | `.local-login/`, тома, сети, порты не изменились; работающего `make demo` не было (задача 2.3 открыта) |
| `make test-ci` на чистой копии рабочего дерева (без `product-test`, без `vendor` и `node_modules`) | код 0, `OK (34 tests, 34 assertions)`, 66 с; `git status` после прогона пуст |
| Временная ветка копии: `interval '30 minutes'` → `'29 minutes'` в `AccountEventsController` и `RegistrationCancellationController` | `make test-ci` — код 2, `Failures: 1`: `account-events.php [REG-004 REG-005] … Требования: REG-004, REG-005`, утверждение в строке 136 |
| Временная копия: `assert(false && …)` в `registration-rate.php` | падение `registration-rate.php [NFR-002]` с текстом утверждения и строкой 26 |
| Временная копия: лишний `tests/unlisted.php` и запись `removed.php` без файла | раннер не запустил ни одного теста: оба расхождения перечислены, код 2 у `make` |
