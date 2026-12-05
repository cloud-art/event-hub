# 2.1. Чистый и повторный запуск демонстрации

План прогона OPS-005, не протокол успеха. Основание: [задача 2.1](tasks.md), [критерии первого и повторного запуска](specs/local-environment/spec.md), [штатный запуск](../../../README.md#запуск-одной-командой).

## До запуска

Только отдельная чистая машина или ВМ Linux со своим локальным Docker. На текущей машине заняты `3182`, `9182`, `8026`: другой клон, смена портов или остановка владельцев портов не подходят. Не подключать Docker-сокет хоста, его тома, сети, `.env`, реквизиты или внешние службы. Нужны браузер, Git с доступом к закреплённому `product-test`, Docker Compose v2 с `!override`, Make, Python 3, OpenSSL, curl, flock, доступ к дистрибутиву Битрикса и реестрам образов и пакетов.

Базовая версия для этого прогона: `1fe017e`. Передать коммит на ВМ, например клонированием из локальной копии репозитория; наличие коммита в удалённой ветке не предполагается. Из корня свежего клона в одной чистой Bash-сессии:

```bash
set -eu
test "$(git rev-parse HEAD)" = "$(git rev-parse '1fe017e^{commit}')"
git rev-parse HEAD :product-test
docker compose version
git status --short
docker context ls
docker ps -a
docker volume ls
docker network ls
ss -H -ltn '( sport = :3181 or sport = :3182 or sport = :9182 or sport = :8181 or sport = :8026 )'
for path in .env .eventhub-env .local-login apps/bitrix/.local product-test/.env; do test ! -e "$path"; done
export LOGIN_PROJECT="review21-$(openssl rand -hex 12)"
```

Продолжать только при чистом дереве, пустом выводе `ss`, без контейнеров, томов и прикладных сетей. Убедиться, что Docker указывает именно на эту ВМ, нет переопределений `DOCKER_HOST`, `COMPOSE_*`, портов, адресов API, шлюза или SMTP. Записать версии Git из вывода, версию Compose и имя проекта. До установки **сам проверяющий** читает условия демоверсии Битрикса и явно подтверждает согласие. Без согласия остановиться; не наследовать `BITRIX_ACCEPT_LICENSE` из окружения.

## Первый запуск

Только после согласия выполнить `BITRIX_ACCEPT_LICENSE=1 timeout 3600 make demo`. Не создавать файл режима, не запускать `make up`, не наполнять CMS вручную. При ошибке записать этап и код выхода; не удалять тома и не повторять установку вслепую. Порядок восстановления после прерванной сборки описан в README.

1. Дождаться кода `0`. Встроенная [проверка поставки](../../../infra/login/check-delivery.py) сверяет ID и цены `dev-open-meeting` (0) и `dev-paid-meeting` (>0) в Symfony на `localhost:3182` и заголовки обеих страниц на `localhost:3181`, проверяет `/health` шлюза на `8181` и доступность Mailpit на `8026`.
2. Открыть обе карточки на штатном сайте. Проверить вход организатора из `.local-login/organizer.json` на `/organizer/events` и в CMS на `http://localhost:9182/bitrix/admin/eventhub_organizer.php` (логин CMS — часть email до `@`). Ожидается назначенное `print-studio`, без полномочий администратора. Пароли, токены, адреса участников и содержимое файлов с реквизитами в протокол не включать.
3. До повтора создать контрольные данные **через сайт**, не через БД: под обычным тестовым аккаунтом оформить участие в бесплатной встрече и проверить кабинет и персональное письмо в Mailpit. Для платной встречи пройти на страницу локального шлюза, оплатить тестовый платёж и дождаться подтверждения в кабинете и письма: один `/health` не проверяет обратное уведомление. Зафиксировать ID записей и платежа, сумму, назначения и роли. Если встреча уже прошла или регистрация закрыта, записать блокер; не переносить дату старой карточки ради успеха.

## Повтор без потери данных

В том же клоне с тем же `LOGIN_PROJECT` снять контрольный снимок **после** подтверждения операций. Команда читает только локальную тестовую БД, без имён, адресов и паролей:

```bash
snapshot() {
  local db
  db=$(docker ps -q --filter "label=com.docker.compose.project=${LOGIN_PROJECT}-bx-catalog" \
    --filter 'label=com.docker.compose.service=db')
  timeout 30 docker exec -i "$db" psql -XAt -v ON_ERROR_STOP=1 -U eventhub -d eventhub <<'SQL'
SELECT id, published, md5(content::text) FROM events ORDER BY id;
SELECT id FROM accounts ORDER BY id;
SELECT account_id, role FROM staff_roles ORDER BY 1,2;
SELECT event_id, account_id FROM organizer_assignments ORDER BY 1;
SELECT bitrix_user_id, account_id FROM bitrix_staff_links ORDER BY 1;
SELECT group_id, id, cancelled_at FROM registrations ORDER BY id;
SELECT gateway_payment_id, captured_at FROM paid_payment_attempts ORDER BY hold_id;
SQL
}
umask 077
evidence=$(mktemp -d)
snapshot > "$evidence/before"
timeout 3600 make demo
snapshot > "$evidence/after"
diff -u "$evidence/before" "$evidence/after"
```

Критерий: второй `make demo` без флага лицензии завершился кодом `0`, `diff` пуст, обе карточки по-прежнему доступны. Прежними реквизитами повторно войти и увидеть прежние участия и область доступа организатора. Не создавать повторную запись или оплату для сверки. Хранить `.local-login/`, `apps/bitrix/.local/` и тома до окончания сравнения.

## Граница prod и решение

`timeout 90 python3 infra/prod/tests/recovery-config.py` проверяет конфигурацию без запуска служб: отсутствуют демонстрационные сервисы и обе переменные `EVENTHUB_DEV_*`, токен Битрикса в prod обязателен. При подготовке на `1fe017e` проверка завершилась кодом `0`; это не доказывает первичную установку, работу публичных доменов или промышленный выпуск. Не использовать реальные параметры prod. Для проверки поведения после демонстрации выполнить на отдельном тестовом проекте той же изолированной ВМ `timeout 1800 bash infra/prod/tests/smoke.sh` при свободных `13280` и `18280`. Сценарий проверяет, в частности, что до тестовой подготовки аккаунтов их ноль, и удаляет собственные тестовые тома при выходе.

В протокол внести версии, проект, согласие, результаты первого и повторного запуска, сверки данных и prod-проверки либо первый блокер. После фиксации результата остановить только свою демонстрацию: `timeout 180 make login-down` с прежним `LOGIN_PROJECT`; не применять `down -v`, `prune` или `reset`. Пока нет прогона на чистой ВМ, 2.1 остаётся открытой.
