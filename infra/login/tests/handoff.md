# Приёмка на одной ВМ: 2.1 → 2.2 → 1.3

Это порядок проверки, не протокол успеха. Цель всех трёх шагов одна: одноразовая установка только с тестовыми данными. Для сценариев нужен второй, соседний клон без запущенного стенда. Ничего не копировать из установленной CMS. Все блоки выполнять подряд в одной чистой сессии Bash на новой Linux-ВМ со штатным локальным Docker (контекст `default`); не менять пользователя между командами.

## 2.1. Чистая установка

Нужны зависимости из README, `ss`, свободные штатные порты и доступ к закреплённому `product-test`. До запуска оператор подтверждает происхождение ВМ и отсутствие внешнего кеша, архивов CMS и перенесённых данных. Ввести источники Git и полные SHA поставки и клона сценариев. Они могут совпадать. Если сценарии ещё не вошли в Git, из корня рабочего дерева на машине подготовки передать на ВМ только перечисленные файлы (не архив CMS, не реквизиты):

```bash
set -euo pipefail
read -r -p 'SSH-адрес оператора на новой ВМ: ' vm
bundle=$(mktemp)
tar -C infra/login/tests -czf "$bundle" cold-preflight.sh handoff-browser.sh handoff-browser.cjs \
  assignments_1_3.py assignments-1-3.php revoke.py revoke-event.php
sha256sum "$bundle"
timeout 120 scp "$bundle" "$vm:handoff-probes.tar.gz"
```

Далее на ВМ:

```bash
set -euo pipefail
read -r -p 'Источник Git поставки (URL или абсолютный путь): ' RELEASE_REPO
read -r -p 'Полный SHA поставки: ' RELEASE_SHA
read -r -p 'Источник Git сценариев (URL или абсолютный путь): ' SCENARIO_REPO
read -r -p 'Полный SHA сценариев: ' SCENARIO_SHA
base=$(mktemp -d)
export COPY="$base/stand" SCENARIO="$base/scenario"
timeout 300 git clone --no-checkout "$RELEASE_REPO" "$COPY"
timeout 60 git -C "$COPY" checkout --detach "$RELEASE_SHA"
timeout 300 git clone --no-checkout "$SCENARIO_REPO" "$SCENARIO"
timeout 60 git -C "$SCENARIO" checkout --detach "$SCENARIO_SHA"
test "$(git -C "$SCENARIO" rev-parse HEAD)" = "$SCENARIO_SHA"
tests="$SCENARIO/infra/login/tests"
if [[ -f "$HOME/handoff-probes.tar.gz" ]]; then
  read -r -p 'SHA-256 комплекта с машины подготовки: ' probes_sha
  printf '%s  %s\n' "$probes_sha" "$HOME/handoff-probes.tar.gz" | sha256sum -c -
  tar -C "$tests" -xzf "$HOME/handoff-probes.tar.gz" -- cold-preflight.sh handoff-browser.sh handoff-browser.cjs \
    assignments_1_3.py assignments-1-3.php revoke.py revoke-event.php
fi
for file in cold-preflight.sh handoff-browser.sh handoff-browser.cjs assignments_1_3.py assignments-1-3.php revoke.py revoke-event.php; do
  test -s "$tests/$file"
done
cd "$COPY"
timeout 60 bash "$tests/cold-preflight.sh" "$RELEASE_SHA"
export LOGIN_PROJECT="reviewroles-$(openssl rand -hex 12)"
printf 'Проект: %s\n' "$LOGIN_PROJECT"
```

При ненулевом коде остановиться, ничего не очищать. Только теперь оператор лично читает и принимает [условия демоверсии](https://www.1c-bitrix.ru/download/files/law/eula_bus.pdf); без согласия не выполнять следующий блок. Флаг действует только для первого `make`, не экспортировать его.

```bash
time timeout 3600 env BITRIX_ACCEPT_LICENSE=1 make
test "$(git -C product-test rev-parse HEAD)" = "$(git rev-parse HEAD:product-test)"
```

Записать ревизии, ОС, версии инструментов, имя проекта, время и код первого запуска либо первый блокер. Кешированный прогон на пустых томах не заменяет 2.1.

## 2.2. Живой маршрут и повтор

Оставаться в `$COPY`. Демо должно предоставить открытые карточки `dev-open-meeting` и `dev-paid-meeting`, три штатных аккаунта, работающие обработчики, шлюз и Mailpit. Сценарий запускает Chromium из собранного установкой образа `$LOGIN_PROJECT-bx-wizard:latest` через сеть хоста. Он сверяет метки проекта и путь клона, основные тома, локальные порты и права `600` на реквизиты. Системный Node.js или отдельный `make up` не нужны.

```bash
test "$(pwd -P)" = "$COPY"
test "$(cat .local-login/demo-staff)" = "$LOGIN_PROJECT-bx"
probe="$tests/handoff-browser.sh"
run=$(openssl rand -hex 12)
timeout 260 bash "$probe" create "$run"
```

`create` сам оформляет по одной записи, проводит один тестовый платёж, проверяет обе записи в кабинете и по одному адресному подтверждению в Mailpit. Три независимые сессии проверяют HTTP `200`/`403` для списков `print-studio` и `city-archive`. Не повторять эти действия вручную. При частичном результате остановиться и сверить записи и платёж, не генерировать новый `run`.

```bash
evidence=$(mktemp -d)
snapshot() {
  local db
  db=$(timeout 15 docker ps -q --filter "label=com.docker.compose.project=$LOGIN_PROJECT-bx-catalog" \
    --filter 'label=com.docker.compose.service=db')
  [[ $db =~ ^[0-9a-f]+$ ]] || return 1
  timeout 30 docker exec -i "$db" psql -XAt -v ON_ERROR_STOP=1 -U eventhub -d eventhub <<'SQL'
SELECT id, published, md5(content::text) FROM events ORDER BY id;
SELECT id FROM accounts ORDER BY id;
SELECT account_id, role FROM staff_roles ORDER BY 1,2;
SELECT event_id, account_id FROM organizer_assignments ORDER BY 1,2;
SELECT bitrix_user_id, account_id FROM bitrix_staff_links ORDER BY 1;
SELECT group_id, id, cancelled_at FROM registrations ORDER BY id;
SELECT gateway_payment_id, captured_at FROM paid_payment_attempts ORDER BY hold_id;
SQL
}
snapshot > "$evidence/before"
timeout 3600 make demo
snapshot > "$evidence/after"
diff -u "$evidence/before" "$evidence/after"
timeout 260 bash "$probe" verify "$run"
```

Ожидаются пустой `diff` и код `0` у `verify`: прежние реквизиты работают, идентификаторы записей, оплаты и писем совпадают, доступ не изменился. Новых записей и платежей `verify` не создаёт. Зафиксировать отдельно «продуктовый маршрут» и «маршрут после чистой установки»; второй результат требует успешного 2.1. Не публиковать реквизиты, адреса участников или письма.

Отдельный маршрут без ВМ на двух HTTP-экспортах остаётся доступен через `snapshot-route.sh` (`stage`, `create`, `repeat`, при прерывании `cleanup`). Он не заменяет маршрут с живой CMS после 2.1 или отзыв назначения.

## 1.3. Назначения

Только после сохранения результата 2.2 перейти к [команде 1.3](assignments-1-3.md). Оставить ВМ, `$COPY`, тома, порты и `LOGIN_PROJECT` прежними. Не запускать новую установку.
