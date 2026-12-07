# Автотесты

Требования к набору — дельта `code-quality-checks` в
[complete-delivery-readiness](../../openspec/changes/complete-delivery-readiness/specs/code-quality-checks/spec.md)
(OPS-001, OPS-003, OPS-004). Протокол проверки раннера —
[test-runner.md](../../openspec/changes/complete-delivery-readiness/test-runner.md).

## Команды

Из корня репозитория; нужен только Docker с Compose v2. PHP, Composer и Node.js на машине не нужны.

```sh
make test       # весь набор по доступному окружению
make test-ci    # подмножество с меткой ci, как в задании CI
```

Обе команды создают Compose-проект `eventhub-test-<суффикс>` (суффикс случайный), запускают в нём
PHPUnit и удаляют контейнеры и сеть проекта при выходе. Порты на хост не публикуются, томов нет:
PostgreSQL хранит данные в `tmpfs`. Тома, сети, реквизиты `.local-login/` и порты демонстрационного
стенда (`make demo`) и других проектов команды не трогают. Код выхода ненулевой при любом падении.

Переменные:

| Переменная | Назначение |
| --- | --- |
| `EVENTHUB_TEST_FILTER=<подстрока>` | запустить только тесты, в имени которых есть подстрока (например, `registration-api` или `web/`) |
| `EVENTHUB_TEST_WEB=0` | в `make test` не собирать сайт и пропустить браузерные сценарии (метка `web`) |
| `EVENTHUB_TEST_ENV=db,export-fixture,…` | явный список доступного окружения вместо вычисленного |
| `EVENTHUB_TEST_SUFFIX=<суффикс>` | фиксированное имя проекта `eventhub-test-<суффикс>` |

Аргументы PHPUnit передаются сценарию после области `local` или `ci`: `sh infra/test/run.sh local --testdox`.

Первый `make test` собирает образы `eventhub-test-api:local`, `eventhub-test-browser:local`,
`eventhub-test-doubles:local`, `eventhub-test-stack-api:local` и `eventhub-test-stack-web:local`: это несколько минут и нужен доступ к Docker Hub,
Packagist и npm. Повторные прогоны используют кеш сборки.

## Окружение и метки

Каждый тест описан в [apps/api/tests/manifest.yaml](../../apps/api/tests/manifest.yaml): ID требований,
нужное окружение, признак `ci`, переменные и аргументы. Раннер не запускается, если файл каталога
`apps/api/tests/` отсутствует в манифесте или запись ссылается на несуществующий файл.

| Метка | Что даёт | `make test` | `make test-ci` |
| --- | --- | --- | --- |
| `db` | PostgreSQL 17; адаптер создаёт отдельную пустую БД на каждый тест и удаляет её после | да | да |
| `export-fixture` | nginx по контракту `GET export:8090/events` с [зафиксированным экспортом сида Битрикса](../../infra/test/export/events.json); временный источник `http://source/events.json` | да | да |
| `doubles` | собственные шлюз (`gateway:8080`) и Mailpit (`mailpit`/`smtp`, а также `127.0.0.1:2525`/`8025`) из `product-test`; перед тестом состояние шлюза и почты очищается | если получен `product-test` | нет |
| `chaos` | сбои шлюза на время теста (`gateway_chaos`) или переключаемые самим тестом | вместе с `doubles` | нет |
| `web` | API и сайт из исходников на данных экспорта, Chromium и `playwright-core` из `devDependencies` | да, если не `EVENTHUB_TEST_WEB=0` | нет |
| `bitrix` | установленная демоверсия Битрикса | нет: тесты пропускаются | нет |

Тест, которому не хватает окружения, и запись с `external` (сценарий вне адаптера, например
с Битриксом или Unleash) отмечаются пропущенными с причиной и не засчитываются как пройденные.
В CI сценарии с меткой `bitrix` заменяет `export-fixture-contract.php`: проверка контракта экспорта
на зафиксированных данных тем же разбором, что у `bin/sync.php`.

Браузерный сценарий кабинета `web/account-events.cjs` (REG-005, API-001, UI-003) в манифесте отмечен
`external`: ему нужны один сайт для cookie (TLS-прокси на `web.eventhub.test` и `api.eventhub.test`),
письма подтверждения через `account-mail` и Mailpit, открытая бесплатная запись. Его запускает отдельный стенд:

```sh
sh infra/test/account-browser.sh
```

Скрипт создаёт проект `eh-account-browser-<суффикс>` из образов `make test` (без портов хоста и томов, БД в `tmpfs`),
прогоняет сценарий, затем `infra/test/account-browser-bearer.php` сверяет ответы кабинета для Bearer-клиента
и cookie-сессии тех же аккаунтов и удаляет проект. Код выхода ненулевой при любом расхождении.

Фикстура экспорта повторяет то, что `seed.php` Битрикса создаёт из `infra/source/events.json`.
После изменения сида или контракта экспорта её пересобирают:

```sh
docker run --rm -v "$PWD":/r:ro -w /r php:8.5-cli-alpine php infra/test/export/generate.php > infra/test/export/events.json
```

## Как устроен прогон

- [infra/test/run.sh](../../infra/test/run.sh) выбирает Compose-файлы `infra/test/compose*.yaml` по окружению
  и запускает `vendor/bin/phpunit` в образе раннера.
- Адаптер [ScriptTest](../../apps/api/tests/phpunit/ScriptTest.php) превращает каждую запись манифеста
  в тест PHPUnit. Скрипт `apps/api/tests/*.php` запускается отдельным процессом
  `php -d zend.assertions=1 -d assert.exception=1`, `*.sh` — через `sh`, браузерный сценарий
  `web/<файл>` — `node apps/web/tests/<файл>`. Тест пройден, если процесс завершился с кодом 0.
- Имя теста содержит файл и ID требований, например `account-events.php [REG-004 REG-005]`;
  при падении выводятся код выхода, требования и последние 40 строк вывода.

## Добавить тест

1. Написать скрипт в `apps/api/tests/` на `assert` (код 0 — успех) или класс PHPUnit в `apps/api/tests/phpunit/`.
   Скрипт получает `DB_DSN` своей пустой БД; сервисы окружения доступны по именам `export`, `source`,
   `gateway`, `mailpit`, `web`, `api`.
2. Добавить запись в `apps/api/tests/manifest.yaml`: `requirements`, `env`, `ci` и при необходимости
   `vars`, `args`, `stdin`, `prepare: migrate`, `gateway_chaos`, `timeout`. Вспомогательный файл,
   который не запускается сам, — в раздел `helpers` с `used_by`. Браузерный сценарий — запись
   `web/<файл>` с окружением `web`.
3. Запустить `EVENTHUB_TEST_FILTER=<имя> make test`, затем `make test-ci`, если тест помечен `ci`.

## CI

Задание `tests` в [.github/workflows/quality.yml](../../.github/workflows/quality.yml) выполняет `make test-ci`
на каждом запросе на слияние и затем `git diff --exit-code`. Задание поднимает только PostgreSQL
и фикстуру экспорта; `product-test` (отдельный репозиторий) в CI не нужен.

## Связь с матрицей приёмки

Тесты требования находятся поиском ID в манифесте, например `grep -n "PAY-002" apps/api/tests/manifest.yaml`.
Результат последнего прогона — вывод `make test` на кандидате (задача 6.13 change
complete-delivery-readiness переносит его в [матрицу приёмки](../delivery/acceptance-matrix.md)).
