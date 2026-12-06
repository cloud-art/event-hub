# Приёмка в Ubuntu WSL: 2.1 → 2.2 → 1.3

Это порядок проверки, не протокол успеха. Основа: `/tmp/eventhub-native-GT4lH8dT/check.sh`
для кандидата `ae6af53`. Не перезапускать этот файл вслепую: в нём закреплены каталог
и сборщик конкретной попытки. Для нового прогона нужны новые имена и отдельное окно
недоступности исходного демо. Все команды выполняет один оператор в существующей Ubuntu WSL
на её **нативном Docker Engine**, без Docker Desktop, второй ВМ, гостевой ОС и SSH.

## Подготовка

Прежде чем останавливать оригинал, согласовать окно, проверить зависимости из README,
доступ к Git, реестрам и дистрибутиву CMS. Оператор лично принимает условия демоверсии
для новой установки. Не копировать из оригинала тома, архив, `.env`, реквизиты или лицензионные
настройки. Не выполнять `down -v`, `prune`, сброс Docker или удаление старых томов.

Блоки ниже составляют **один Bash-скрипт**: обработчик выхода должен действовать вплоть
до окончания 1.3. Запускать в окружении без переопределений Docker, Compose, Make, портов
и режима EventHub. `repo` указывает на рабочее дерево кандидата, но его CMS не используется тестами.

```bash
set -Eeuo pipefail
umask 077
repo=/home/kirart/Projects/event-hub
sha=$(git -C "$repo" rev-parse --verify 'ae6af53^{commit}')
base=$(mktemp -d /tmp/eventhub-native-XXXXXXXX)
printf 'Каталог протокола и восстановления: %s\n' "$base"
export LOGIN_PROJECT="reviewroles-$(openssl rand -hex 12)"
export BUILDX_BUILDER="eh-native-$(openssl rand -hex 8)" BUILDKIT_PROGRESS=plain
printf '%s\n' "$LOGIN_PROJECT" > "$base/project"
printf '%s\n' "$BUILDX_BUILDER" > "$base/builder"
timeout 300 git clone --no-local --no-checkout --no-recurse-submodules "$repo" "$base/stand"
cd "$base/stand"
(umask 022; timeout 60 git checkout --detach "$sha")
test "$(git rev-parse HEAD)" = "$sha"
test -z "$(git status --porcelain --ignore-submodules=none)"
for f in .local-login apps/bitrix/.local .env .eventhub-env product-test/.git; do
  [[ ! -e $f && ! -L $f ]]
done
test -z "${DOCKER_HOST+x}${DOCKER_CONTEXT+x}${DOCKER_CONFIG+x}${BITRIX_ACCEPT_LICENSE+x}"
test "$(docker context show)" = default
test "$(docker context inspect default -f '{{.Endpoints.docker.Host}}')" = unix:///var/run/docker.sock
docker info --format '{{.OperatingSystem}} {{.Name}}' | tee "$base/engine"
grep -qi ubuntu "$base/engine"
test -z "$(docker volume ls -q --filter name="$LOGIN_PROJECT")"
for p in "$LOGIN_PROJECT-bx" "$LOGIN_PROJECT-bx-catalog"; do
  test -z "$(docker ps -aq --filter "label=com.docker.compose.project=$p")"
done
timeout 120 docker buildx create --driver docker-container --driver-opt default-load=true --name "$BUILDX_BUILDER"
timeout 180 docker buildx inspect --bootstrap "$BUILDX_BUILDER" > "$base/buildx-inspect"
timeout 60 docker buildx du --builder "$BUILDX_BUILDER" | tee "$base/buildx-before"
grep -Eq '^Total:[[:space:]]+0B[[:space:]]*$' "$base/buildx-before"
```

Сохранить полный SHA, `uname -a`, версии Docker Engine, Compose и buildx. Отдельный пустой
кеш сборки и новые тома **не означают пустой Docker-хост**: образы движка и оригинальные
тома остаются. Если нужен критерий «изначально пустой Docker», так его и оставить непроверенным.

## Защита оригинала

Затрагиваются только пять уже работающих контейнеров, занимающих штатные порты.
Не останавливать базы и не освобождать порт завершением неизвестного процесса.
До остановки сохранить неизменяемые ID и сверить метки и путь каждого проекта.

```bash
original=()
for service in cms web api gateway mailpit; do
  p=eventhub-login-bx-catalog; dir=$repo
  if [[ $service == cms ]]; then p=eventhub-login-bx; dir=$repo/apps/bitrix; fi
  name=$p-$service-1
  test "$(docker inspect -f '{{.State.Running}}' "$name")" = true
  test "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$name")" = "$p"
  test "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$name")" = "$service"
  test "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$name")" = "$dir"
  original+=("$(docker inspect -f '{{.Id}}' "$name")")
done
printf '%s\n' "${original[@]}" > "$base/original.ids"
restore() {
  rc=$?; trap - EXIT INT TERM; set +e
  failed=0
  for p in "$LOGIN_PROJECT-bx-catalog" "$LOGIN_PROJECT-bx"; do
    ids=$(timeout 15 docker ps -q --filter "label=com.docker.compose.project=$p") || { failed=1; continue; }
    if [[ -n $ids ]]; then timeout 120 docker stop $ids || failed=1; fi
  done
  timeout 90 docker start "${original[@]}" || failed=1
  for id in "${original[@]}"; do
    [[ $(timeout 10 docker inspect -f '{{.State.Running}}' "$id") == true ]] || failed=1
  done
  printf 'Этапы: код %s; восстановление контейнеров: код %s\n' "$rc" "$failed" | tee "$base/restore.log"
  (( failed == 0 )) || exit 1
  exit "$rc"
}
trap restore EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
timeout 90 docker stop "${original[@]}"
listeners=$(timeout 10 ss -H -ltn '( sport = :3181 or sport = :3182 or sport = :9182 or sport = :8181 or sport = :8026 )')
test -z "$listeners"
```

## 2.1. Установка

```bash
date -Is > "$base/started"
time timeout --foreground -k 30 3600 make > "$base/make.log" 2>&1
test "$(git -C product-test rev-parse HEAD)" = "$(git rev-parse HEAD:product-test)"
test "$(cat .local-login/demo-staff)" = "$LOGIN_PROJECT-bx"
printf 'MAKE_OK\n'
```

Нужны код `0` обычного `make`, закреплённый подмодуль, маркер своей установки и журнал
сборки с выбранным сборщиком. Если ревизия требует дополнительных действий для установки,
не подменять команду и не ставить отметку успеха: сохранить первый блокер.

## 2.2. Маршрут и повтор

```bash
run=$(openssl rand -hex 12)
printf '%s\n' "$run" > "$base/run"
timeout 270 bash "$repo/infra/login/tests/handoff-browser.sh" create "$run" > "$base/create.log" 2>&1
printf 'CREATE_OK\n'
timeout --foreground -k 30 1800 make demo > "$base/repeat.log" 2>&1
timeout 270 bash "$repo/infra/login/tests/handoff-browser.sh" verify "$run" > "$base/verify.log" 2>&1
printf 'REPEAT_OK\n'
```

`create` один раз проводит бесплатную и платную записи, тестовую оплату, проверяет письма,
кабинет и доступы. `verify` входит прежними реквизитами и сравнивает результат с сохранённым
для **того же** `run`, не оформляя заново. При частичном результате новый `create` запрещён
до разбора. Отдельно записать «маршрут на копии» и условия установки, после которой он пройден.

## 1.3. Назначения

```bash
timeout --foreground -k 30 8400 python3 "$repo/infra/login/tests/assignments_1_3.py" \
  --licensed-disposable-copy "$PWD" > "$base/roles.log" 2>&1
printf 'ROLES_OK\n'
```

Это [проверка назначений](assignments-1-3.md) на уже установленной копии. Проверяющий сценарий
лежит снаружи, цель изменений только `$base/stand`. Нужны подтверждения исходного `print-studio`,
сохранения двух назначений после повтора, отзыва только обязательного назначения, отказа следующего
повтора по ожидаемой причине, запрета чужих списков и файла и потери свежести прав.

## Завершение

После выхода скрипта сверить `restore.log`, исходные ID и доступность исходного сайта, API,
CMS, шлюза и Mailpit на прежних портах. Статус `Running` сам по себе не подтверждает готовность.
При аварийном завершении WSL или `SIGKILL` обработчик может не сработать: из `$base/project`
взять точные имена двух проектов копии, проверить их метки, остановить **только** их работающие
контейнеры и запустить пять сохранённых ID из `$base/original.ids`. Ничьи тома не удалять.

В протокол перенести длительность, коды и обезличенные результаты из `make.log`, `create.log`,
`repeat.log`, `verify.log`, `roles.log` и факт восстановления оригинала. Появление файла лога,
одного маркера или окончание по таймауту не доказывают прохождение остальных этапов.
