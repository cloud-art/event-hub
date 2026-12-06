#!/usr/bin/env bash
# Только чтение. Не принимает лицензию и не готовит окружение.
set -euo pipefail
fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# = 1 && $1 =~ ^[0-9a-f]{40}$ ]] || fail 'Нужен полный ожидаемый SHA передаваемой ревизии.'
[[ $(pwd -P) = "$(git rev-parse --show-toplevel)" && $(git rev-parse HEAD) = "$1" ]] ||
    fail 'Нужен корень клона точной передаваемой версии.'
[[ -z $(env | sed -nE 's/^((EVENTHUB_|LOGIN_|BITRIX_|BX_|DOCKER_|COMPOSE_|GATEWAY_|ACCOUNT_|MAKEFLAGS=|MAKEFILES=)[^=]*).*/x/p') ]] ||
    fail 'Начните в новой сессии без переопределений Docker, Make и стенда.'
changes=$(git status --porcelain --ignore-submodules=none)
[[ -z $changes ]] || fail 'Рабочее дерево не чистое.'
for path in .env .eventhub-env .local-login apps/bitrix/.local product-test/.env; do
    [[ ! -e $path && ! -L $path ]] || fail "Есть прежнее состояние: $path"
done
for tool in docker make python3 openssl curl flock ss; do command -v "$tool" >/dev/null || fail "Нет $tool"; done
endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}' "$(docker context show)")
[[ $endpoint = unix:///* ]] || fail 'Docker не использует локальный сокет.'
docker compose version
for kind in 'ps -aq' 'image ls -aq' 'volume ls -q' 'network ls -q --filter type=custom'; do
    result=$(docker $kind)
    [[ -z $result ]] || fail "Docker не пуст: docker $kind"
done
cache=$(docker system df --format '{{.Type}}:{{.TotalCount}}')
grep -Fxq 'Build Cache:0' <<<"$cache" || fail 'Не подтверждён пустой кеш сборки.'
ports=$(ss -H -ltn '( sport = :3181 or sport = :3182 or sport = :9182 or sport = :8181 or sport = :8026 )')
[[ -z $ports ]] || fail 'Порты демо заняты.'
cat /etc/os-release
docker version --format '{{.Server.Version}}'
git --version
make --version | head -n 1
python3 --version
git rev-parse HEAD HEAD:product-test
printf '%s\n' 'Локальные условия проверены. Новизну ВМ, отсутствие внешних кешей и принятие лицензии подтверждает оператор.'
