#!/usr/bin/env bash
set -euo pipefail
# Команды после клонирования работают только из частной копии.
if [[ ${1:-} == clone ]]; then
    dir=$(mktemp -d /tmp/eh-paid-XXXXXXXX)
    git clone --quiet --no-local --no-recurse-submodules . "$dir"
    bash "$0" overlay "$dir"
    printf '%s\n' "$dir"
    exit
fi
if [[ ${1:-} == overlay ]]; then
    dir=$(realpath "$2")
    [[ $dir == /tmp/eh-paid-* && -d $dir/.git && $(git -C "$dir" rev-parse HEAD) == "$(git rev-parse HEAD)" ]]
    # Исходники и конфигурация сборки, без зависимостей, .env и локальных томов.
    paths=(apps infra Makefile compose.yaml compose.bitrix-catalog.yaml)
    git ls-files -m -o --exclude-standard -z -- "${paths[@]}" |
      while IFS= read -rd '' path; do
        if [[ -f $path ]]; then install -D -m "$(stat -c %a "$path")" "$path" "$dir/$path"
        else rm -f -- "$dir/$path"; fi
      done
    exit
fi
[[ $PWD == /tmp/eh-paid-* && $(git rev-parse --show-toplevel) == "$PWD" ]]
run=${PWD##*/}
run=${run,,}
export BITRIX_PROJECT=$run-bx BITRIX_CONTENT_NETWORK=$run-content
export BITRIX_PORT=${BITRIX_PORT:-0} COMPOSE_PARALLEL_LIMIT=1
export ACCOUNT_WEB_ORIGIN=https://web.eventhub.test ACCOUNT_API_ORIGIN=https://api.eventhub.test
dir=infra/paid-checkout
bx=(docker compose -p "$BITRIX_PROJECT" --env-file apps/bitrix/.local/settings.env -f apps/bitrix/compose.yaml)
[[ ${ATTEMPT:-1} =~ ^[1-9][0-9]*$ ]]
catalog=$run-catalog
if [[ ${ATTEMPT:-1} != 1 ]]; then catalog+="-${ATTEMPT}"; fi
catcmd=(docker compose -p "$catalog" -f compose.yaml -f compose.bitrix-catalog.yaml -f infra/login/compose.yaml -f "$dir/compose.yaml")
case "$1" in
bitrix) BITRIX_ACCEPT_LICENSE=1 make bitrix-up; exit;;
esac
umask 077
mkdir -p .local-login/tls
[[ -s .local-login/secret ]] || openssl rand -hex 32 > .local-login/secret
export GATEWAY_SECRET=$(<.local-login/secret)
case "$1" in
up)
    [[ -s .local-login/tls/server.crt ]] || openssl req -x509 -newkey rsa:2048 -nodes -days 3 \
        -subj '/CN=web.eventhub.test' -addext 'subjectAltName=DNS:web.eventhub.test,DNS:api.eventhub.test' \
        -keyout .local-login/tls/server.key -out .local-login/tls/server.crt
    cp .local-login/tls/{server,ca}.crt
    "${bx[@]}" exec -T cms php83 -d short_open_tag=On < "$dir/publish.php"
    for service in init sync api web gateway browser prepare confirmations account-mail payment-notifications payment-refunds; do
        "${catcmd[@]}" build "$service"
    done
    "${catcmd[@]}" up -d --no-build sync api web proxy smtp mailpit account-mail gateway confirmations payment-notifications payment-refunds
    "${catcmd[@]}" exec -T sync sh bin/sync.sh once
    "${catcmd[@]}" exec -T db psql -v ON_ERROR_STOP=1 -U eventhub -c \
        "INSERT INTO registration_flag_snapshot VALUES(true,'{\"version\":1,\"features\":[{\"name\":\"paid-registration-public\",\"enabled\":true,\"strategies\":[{\"name\":\"default\",\"parameters\":{}}]},{\"name\":\"paid-registration-staff\",\"enabled\":false,\"strategies\":[]}]}') ON CONFLICT(singleton) DO UPDATE SET config=excluded.config"
    for ((i=0;i<60;i++)); do
        if "${catcmd[@]}" exec -T proxy wget -qO /dev/null http://web:3000/events/print-studio &&
           "${catcmd[@]}" exec -T proxy wget -qO /dev/null http://api:8080/api/v1/events/print-studio; then break; fi
        ((i < 59)) || exit 1
        sleep 2
    done
    "${catcmd[@]}" run -T --rm --no-deps --user "$(id -u):$(id -g)" prepare
    ;;
check)
    counts=$("${catcmd[@]}" exec -T db psql -At -U eventhub -c 'SELECT (SELECT count(*) FROM paid_hold_requests),(SELECT count(*) FROM registration_groups)')
    [[ $counts == '0|0' ]] || { echo "Не чистый профиль: $counts"; exit 1; }
    "${catcmd[@]}" run -T --rm --no-deps browser check
    ;;
compose) shift; exec "${catcmd[@]}" "$@";;
down)
    "${catcmd[@]}" --profile '*' down
    "${bx[@]}" --profile '*' down
    ;;
*) exit 2;;
esac
