# Команды приёмочного стенда

Документ описывает локальную проверку из свежего клона. Рабочие проекты
`eventhub-*` и их тома нельзя использовать для приёмки. Для каждого прогона
нужны уникальные имена Compose-проектов, сети, порты и секреты.

## Основной каталог

```sh
git clone --no-local --no-recurse-submodules . /tmp/eventhub-acceptance-YYYYMMDD
cd /tmp/eventhub-acceptance-YYYYMMDD
git rev-parse --short HEAD
git submodule status

COMPOSE="docker compose -p eventhub-acceptance-YYYYMMDD"
make COMPOSE="$COMPOSE" up
make COMPOSE="$COMPOSE" check
make COMPOSE="$COMPOSE" down
```

`up` собирает API и сайт, создаёт PostgreSQL, применяет схему, импортирует
временный источник и вызывает проверку. `check` показывает первый
неработающий слой. `down` останавливает только выбранный проект и сохраняет
его тома для проверки восстановления. Повторный `up` проверяет сохранность
данных; для чистого состояния нужен новый идентификатор проекта и новый том.

## Битрикс и каталог

В свежем клоне задаются отдельные значения. Переменную
`BITRIX_CONTENT_NETWORK` нужно передавать каждой команде, иначе Compose
обратится к общей сети `eventhub-content`.

```sh
export RUN=eventhub-acceptance-YYYYMMDD
export BITRIX_PROJECT=$RUN-bitrix
export BITRIX_CONTENT_NETWORK=$RUN-content
export BITRIX_PORT=8282
export BITRIX_API_PORT=9280
export BITRIX_WEB_PORT=3280

BITRIX_ACCEPT_LICENSE=1 make bitrix-up
make bitrix-catalog-up
make bitrix-import
make bitrix-check

make bitrix-down
```

Проверять после запуска:

```sh
curl -fsS http://127.0.0.1:$BITRIX_API_PORT/api/v1/events
curl -fsS http://127.0.0.1:$BITRIX_WEB_PORT/events/print-studio
```

`bitrix-up` устанавливает и наполняет CMS, `bitrix-catalog-up` поднимает
импорт, API и сайт, `bitrix-import` выполняет один проход, а `bitrix-down`
останавливает только заданные проект и каталог. Файл
`apps/bitrix/.local/settings.env` содержит локальные секреты и не включается
в Git.

## Двойники

В обычном свежем клоне двойники получают закреплённый подмодуль:

Команды ниже с настройками по умолчанию предназначены **только для выделенной
машины**: сеть `eventhub-doubles` имеет фиксированное имя, а `smoke` и `reset`
меняют данные. На машине с рабочим стендом используйте изолированный вариант
из раздела 3.1 ниже.

```sh
make doubles-up
make -C product-test ps
make -C product-test smoke
make -C product-test calm
make -C product-test chaos-default
make -C product-test reset
make -C product-test down
```

`smoke` проверяет доступность шлюза, партнёра и почты. `calm` выключает сбои,
`chaos-default` возвращает значения из `.env`, `reset` очищает только
платежи, билеты и письма, `down` останавливает двойники. Для платёжного
сценария проверяющий должен видеть страницу оплаты через
`GATEWAY_PUBLIC_URL`; внутренний webhook использует сеть `eventhub-doubles`.

## Диагностика и восстановление

```sh
docker compose -p "$RUN" ps -a
docker compose -p "$RUN" logs --tail=100 api web db
docker compose -p "$BITRIX_PROJECT" --env-file apps/bitrix/.local/settings.env \
  -f apps/bitrix/compose.yaml ps -a
docker compose -p "$BITRIX_PROJECT" --env-file apps/bitrix/.local/settings.env \
  -f apps/bitrix/compose.yaml logs --tail=100 db cms export
```

Порядок разбора: первый контейнер в состоянии `unhealthy` или `exited`,
затем его логи, затем зависимый сервис. Таймаут внешнего сервиса не доказывает
отсутствие результата операции. После перезапуска без удаления томов нужно
повторно проверить карточку, аккаунт, роли и состояние двойников. Удаление
томов (`down -v`) допускается только для отдельного тестового проекта и
только когда сохранность данных больше не нужна.

## Фактическая проверка 3 декабря 2026 года

В свежем клоне `e63d95e` команда `make up` и `make check` прошли. Битрикс и
каталог были проверены на отдельных портах `8282`, `9280` и `3280`; API
вернул три импортированные записи, карточка `print-studio` ответила HTTP 200.
Изолированные проекты после проверки остановлены. Первый запуск до выдачи
доступа к Docker завершился ошибкой доступа к `/var/run/docker.sock`; это
ограничение среды, а не ошибка приложения.

Проверка платного participant journey не выполнена: импортированная карточка
бесплатная и закрыта до 1 марта 2027 года, а публичного маршрута создания
платёжной брони в API нет.

## 3.2: перезапуск на томах из 3.1

3 декабря 2026 года, `e63d95e`, профиль `eh-clean31-0312a`. После `login-down`
из 3.1 подняли только PostgreSQL на томе `eh-clean31-0312a-bx-catalog_postgres`.
До запуска импорта и подготовки в базе уже были три карточки, подтверждённые
аккаунты `1` (участник), `2` (организатор), `3` (администратор) и назначение
`print-studio → 2`. После `make login-up` повторили те же запросы: ID,
признак подтверждения, роли, назначение, публикация и `md5(content::text)`
совпали для всех трёх карточек. У `print-studio` сумма `d0e5caeb7bfc64b9330b0f23eb82c59c`.
Снимок сделан после остановки 3.1, до повторной подготовки; сравнения байтов
со снимком до первоначальной остановки не было.

`make login-check`: три независимые сессии Chromium вошли и вернулись на
карточку. Списки `print-studio`, `city-archive`, `draft-session`:
участник `403/403/403`, организатор `200/403/403`, администратор `200/200/200`.
Шлюз и целевые корпоративные домены этим прогоном не проверялись.

## 3.1: запуск всех компонентов из свежего клона

3 декабря 2026 года: `master` на `e63d95e`, новый клон
`/tmp/eventhub-clean31-dec03-a`. До запуска отсутствовали `.env`, `settings.env`
и `.local-login/`; `product-test` не инициализирован. `sh infra/prepare-doubles.sh`
получил закреплённый `4422b11` из GitLab. Дистрибутив Битрикса скачан заново,
проверка SHA-256 прошла. Образы собирались с локальным кешем Docker.

- `LOGIN_PROJECT=eh-clean31-0312a`, порты `LOGIN_CMS_PORT=35782`,
  `LOGIN_API_PORT=35780`, `LOGIN_WEB_PORT=35781`. С этими переменными
  `BITRIX_ACCEPT_LICENSE=1 make login-up` и `make login-check` завершились
  успешно. Публичный API вернул опубликованные карточки; в Chromium участник,
  организатор и администратор вошли через форму, вернулись на карточку
  и прошли проверки своей области доступа.
- Полный комплект двойников запущен одновременно с профилем входа, но в своей
  сети. В свежем `product-test/.env` из `.env.example` заданы порты шлюза,
  партнёра, SMTP, Mailpit и Toxiproxy `35783`–`35787` соответственно,
  `GATEWAY_PUBLIC_URL=http://localhost:35783`, `GATEWAY_WEBHOOK_URL` пуст.
  Профиль входа использовал собственную почту. Порты и тома рабочего стенда
  не использовались.
- Из `product-test/`, где `OVERLAY` указывает на [файл изоляции](../../infra/acceptance/doubles.yaml)
  из рабочего дерева (его нет в коммите `e63d95e`):

```sh
doubles() { docker compose -p eh-clean31-0312a-doubles --env-file .env \
  -f docker-compose.yml -f "$OVERLAY" "$@"; }
doubles build gateway
doubles up --no-build -d --wait --wait-timeout 60
timeout 260 make smoke
doubles down
```

Первая попытка `up --build` столкнулась с одновременной записью одного тега
тремя сборками (`image ... already exists`). Отдельная сборка общего образа
прошла. `smoke` подтвердил создание и тестовую оплату платежа, выпуск билета
`T-74F61A93`, доступность Mailpit и SMTP. Это не оплата из EventHub и не
проверка восстановления. Для 3.2 оставить клон, его новые секреты и тома.
