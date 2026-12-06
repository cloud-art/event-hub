#!/bin/sh
set -eu
export BITRIX_PROJECT=${LOGIN_PROJECT:-eventhub-login}-bx
export BITRIX_CONTENT_NETWORK=$BITRIX_PROJECT-content
export BITRIX_PORT=${LOGIN_CMS_PORT:-9182}
export BITRIX_API_PORT=${LOGIN_API_PORT:-9180} BITRIX_WEB_PORT=${LOGIN_WEB_PORT:-3181}
export API_PORT=$BITRIX_API_PORT WEB_PORT=$BITRIX_WEB_PORT
overlay=
if [ "$1" = login-localhost-up ]; then
    host=${LOGIN_HOST-localhost}
    case "$host" in localhost|127.0.0.1) ;; *) echo 'LOGIN_HOST: допустимы только localhost и 127.0.0.1.' >&2; exit 1;; esac
    for port in "$WEB_PORT" "$API_PORT"; do
        case "$port" in ''|0*|*[!0-9]*|80) echo 'Нужен числовой порт localhost, отличный от 80.' >&2; exit 1;; esac
        [ "${#port}" -le 5 ] && [ "$port" -le 65535 ] || { echo 'Порт вне диапазона.' >&2; exit 1; }
    done
    export ACCOUNT_WEB_ORIGIN=${ACCOUNT_WEB_ORIGIN-http://$host:$WEB_PORT}
    export ACCOUNT_API_ORIGIN=${ACCOUNT_API_ORIGIN-http://$host:$API_PORT}
    if [ "$ACCOUNT_WEB_ORIGIN" != "http://$host:$WEB_PORT" ] || [ "$ACCOUNT_API_ORIGIN" != "http://$host:$API_PORT" ] || [ "$API_PORT" = "$WEB_PORT" ]; then
        echo 'Адреса должны соответствовать LOGIN_HOST и разным LOGIN_WEB_PORT и LOGIN_API_PORT.' >&2
        exit 1
    fi
    overlay=infra/login/localhost.compose.yaml
else
    export ACCOUNT_WEB_ORIGIN=https://web.eventhub.test ACCOUNT_API_ORIGIN=https://api.eventhub.test
fi
catalog() {
    if [ "${demo_payments:-0}" = 1 ]; then set -- -f infra/login/dev-payments.compose.yaml "$@"; fi
    if [ -n "$overlay" ]; then set -- -f "$overlay" "$@"; fi
    ${COMPOSE:-docker compose} -p "$BITRIX_PROJECT-catalog" -f compose.yaml -f compose.bitrix-catalog.yaml -f infra/login/compose.yaml "$@"
}
cms() {
    ${COMPOSE:-docker compose} -p "$BITRIX_PROJECT" --env-file apps/bitrix/.local/settings.env \
        -f apps/bitrix/compose.yaml exec -T "$@"
}
case "$1" in
login-up|login-localhost-up)
    if [ ! -s apps/bitrix/.local/settings.env ] && [ "${BITRIX_ACCEPT_LICENSE:-}" != 1 ]; then
        echo 'Для первой установки требуется принятие условий демоверсии Битрикса.' >&2
        exit 1
    fi
    exec 9<.
    flock -n 9 || { echo 'Подготовка этого клона уже выполняется.' >&2; exit 1; }
    umask 077
    pending=.local-login/build-pending
    owner="$BITRIX_PROJECT:$(pwd -P)"
    existing=1
    if [ -f .local-login/demo-staff ]; then
        marker=$(cat .local-login/demo-staff)
        [ -z "$marker" ] || [ "$marker" = "$BITRIX_PROJECT" ] || { echo 'Маркер другого проекта.' >&2; exit 1; }
    elif [ -f "$pending" ]; then
        [ "$(cat "$pending")" = "$owner" ] || { echo 'Незавершённая сборка другого проекта или клона.' >&2; exit 1; }
        existing=0
    else
        state=
        if [ -d .local-login ]; then state=$(ls -A .local-login); fi
        if [ -z "$state" ]; then
            volumes=$(docker volume ls --format '{{.Name}}')
            existing=0
            for volume in "$BITRIX_PROJECT"_db "$BITRIX_PROJECT"_www "$BITRIX_PROJECT-catalog_postgres"; do
                if printf '%s\n' "$volumes" | grep -Fxq -- "$volume"; then existing=1; fi
            done
            if [ "$existing" = 0 ]; then
                mkdir -p .local-login
                printf '%s\n' "$owner" > "$pending"
            fi
        fi
    fi
    if [ "$existing" = 1 ]; then
        for kind in account organizer admin; do
            [ -s ".local-login/$kind.json" ] || { echo "Нет исходных реквизитов $kind. Роли не выдаются." >&2; exit 1; }
        done
    fi
    sh infra/prepare-doubles.sh
    mkdir -p .local-login
    if [ -n "$overlay" ] && [ "${EVENTHUB_DEV_ALIASES:-0}" = 1 ]; then
        demo_payments=1
        if [ ! -s .local-login/gateway-secret ]; then openssl rand -hex 32 > .local-login/gateway-secret; fi
        if [ ! -s .local-login/status-token ]; then openssl rand -hex 32 > .local-login/status-token; fi
        export BITRIX_STATUS_TOKEN="$(cat .local-login/status-token)" EVENTHUB_STATUS_API=http://api:8080
        export GATEWAY_SECRET="$(cat .local-login/gateway-secret)" DEV_GATEWAY_ORIGIN="http://$host:${LOGIN_GATEWAY_PORT:-8181}"
        export GATEWAY_URL=http://gateway:8080 GATEWAY_SHOP_ID=eventhub-shop
    fi
    if [ -z "$overlay" ] && [ ! -d .local-login/tls ]; then
        tmp=$(mktemp -d .local-login/tls.XXXXXX)
        trap 'rm -rf "$tmp"' EXIT
        openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj '/CN=EventHub local' \
            -addext 'basicConstraints=critical,CA:TRUE' -keyout "$tmp/ca.key" -out "$tmp/ca.crt" 2>/dev/null
        openssl req -new -newkey rsa:2048 -nodes -subj '/CN=web.eventhub.test' \
            -keyout "$tmp/server.key" -out "$tmp/server.csr" 2>/dev/null
        printf '%s\n' 'subjectAltName=DNS:web.eventhub.test,DNS:api.eventhub.test' \
            'extendedKeyUsage=serverAuth' 'basicConstraints=critical,CA:FALSE' > "$tmp/extensions"
        openssl x509 -req -in "$tmp/server.csr" -CA "$tmp/ca.crt" -CAkey "$tmp/ca.key" \
            -CAcreateserial -days 90 -extfile "$tmp/extensions" -out "$tmp/server.crt"
        rm "$tmp/ca.key" "$tmp/server.csr" "$tmp/extensions" "$tmp/ca.srl"
        chmod 644 "$tmp/ca.crt"
        mv -T "$tmp" .local-login/tls
    fi
    make bitrix-up
    if [ -n "$overlay" ]; then
        catalog up -d --build sync api web mailpit smtp account-mail participant-exports
        if [ "${demo_payments:-0}" = 1 ]; then
            catalog up -d --build gateway confirmations payment-notifications payment-reconciliation payment-refunds
        fi
        catalog build prepare
    else
        catalog up -d --build sync api web proxy mailpit smtp account-mail participant-exports
        catalog build browser prepare
    fi
    demo=0
    if [ -n "$overlay" ] && [ "${EVENTHUB_DEV_ALIASES:-0}" = 1 ]; then
        demo=1
        pair=$(make -s --no-print-directory bitrix-dev-meetings)
        case "$pair" in *[!a-z0-9\ -]*) echo 'CMS вернула неверные ID встреч.' >&2; exit 1;; esac
        DEV_FREE_ID=${pair% *}
        DEV_PAID_ID=${pair#* }
        [ "$pair" = "$DEV_FREE_ID $DEV_PAID_ID" ] &&
            [ "$DEV_PAID_ID" = "dev-paid-meeting${DEV_FREE_ID#dev-open-meeting}" ] &&
            printf '%s' "$DEV_FREE_ID" | grep -Exq 'dev-open-meeting(-[0-9]+)?' || exit 1
        export DEV_FREE_ID DEV_PAID_ID
    fi
    # После начала подготовки аккаунтов повторный запуск может только проверять права.
    if [ "$existing" = 0 ]; then rm -- "$pending"; fi
    ids=$(catalog run -T --rm --no-deps --user "$(id -u):$(id -g)" -e DEV_FREE_ID -e DEV_PAID_ID -e EVENTHUB_DEV_REGISTRATION="$demo" -e REVIEW_EXISTING="$existing" prepare)
    organizer=${ids% *}
    admin=${ids#* }
    case "$organizer:$admin" in *[!0-9:]*|:*|*:) echo 'Подготовка не вернула ID сотрудников.' >&2; exit 1;; esac
    test "$organizer" != "$admin" || exit 1
    if [ "$existing" = 0 ]; then
        cms -e REVIEW_ORGANIZER_ID="$organizer" cms php83 -d short_open_tag=On < infra/login/assign-organizer.php
        catalog exec -T api php bin/staff-role.php grant "$organizer" organizer
        catalog exec -T api php bin/staff-role.php grant "$admin" admin
    fi
    if [ "$demo" = 1 ]; then
        bx=$(REVIEW_CREDENTIALS="$(cat .local-login/organizer.json)" cms -e REVIEW_CREDENTIALS \
            -e REVIEW_EXISTING="$existing" cms php83 -d short_open_tag=On < infra/login/cms-organizer.php)
        case "$bx" in ''|0*|*[!0-9]*) echo 'CMS не вернула ID сотрудника.' >&2; exit 1;; esac
        linked() {
            cms cms php83 -r '
                $token = getenv("BITRIX_STATUS_TOKEN");
                if (!$token || !getenv("EVENTHUB_STATUS_API")) exit(1);
                $context = stream_context_create(["http"=>["timeout"=>3, "follow_location"=>0,
                    "header"=>"Authorization: Bearer ".$token."\r\n"]]);
                $body = @file_get_contents(getenv("EVENTHUB_STATUS_API")."/internal/bitrix/organizer/".$argv[1], false, $context);
                exit((json_decode($body ?: "null", true)["accountId"] ?? null) === $argv[2] ? 0 : 1);' "$bx" "$organizer"
        }
        if ! linked; then
            [ "$existing" = 0 ] || { echo 'Действующая связь CMS с организатором не подтверждена.' >&2; exit 1; }
            catalog exec -T api php bin/bitrix-staff-link.php link "$bx" "$organizer"
            linked || { echo 'CMS не подтвердила привязку через API.' >&2; exit 1; }
        fi
    fi
    catalog exec -T api php -r '
        require "vendor/autoload.php";
        $access = new App\Organizer\Participants(new PDO(getenv("DB_DSN"),getenv("DB_USER"),getenv("DB_PASSWORD")));
        $deadline = time()+60;
        do {
            $ids = array_column($access->events((int)$argv[1]), "id");
            if ($argv[2] === "1" ? in_array("print-studio", $ids, true) : $ids === ["print-studio"]) exit(0);
            sleep(1);
        } while (time()<$deadline);
        fwrite(STDERR,"Не подтверждено назначение из Битрикса.\n"); exit(1);' "$organizer" "$existing"
    if [ -n "$overlay" ]; then
        echo "Откройте $ACCOUNT_WEB_ORIGIN/login в обычном браузере. Организатор: .local-login/organizer.json"
        if [ "$demo" = 1 ]; then
            python3 infra/login/check-delivery.py
            printf '%s %s\n' "$DEV_FREE_ID" "$DEV_PAID_ID" > .local-login/dev-meetings.tmp
            mv .local-login/dev-meetings.tmp .local-login/dev-meetings
            printf 'Бесплатная встреча: %s/events/%s\nПлатная встреча: %s/events/%s\n' "$ACCOUNT_WEB_ORIGIN" "$DEV_FREE_ID" "$ACCOUNT_WEB_ORIGIN" "$DEV_PAID_ID"
            echo "CMS организатора: http://$host:$BITRIX_PORT/bitrix/admin/eventhub_organizer.php"
        fi
    else
        echo 'Реквизиты: .local-login/account.json, organizer.json и admin.json в том же каталоге. Для входа выполните make login-browser.'
    fi
    printf '%s\n' "$BITRIX_PROJECT" > .local-login/demo-staff
    ;;
login-down)
    if [ -s .local-login/gateway-secret ]; then
        demo_payments=1
        export GATEWAY_SECRET="$(cat .local-login/gateway-secret)" DEV_GATEWAY_ORIGIN=http://localhost:${LOGIN_GATEWAY_PORT:-8181}
    fi
    catalog --profile '*' down
    make bitrix-down
    ;;
login-browser)
    : "${DISPLAY:?Нужен локальный графический дисплей X11 или XWayland.}"
    auth=${XAUTHORITY:-$HOME/.Xauthority}
    test -r "$auth"
    # Отдельный файл с cookie дисплея; не открываем доступ через xhost.
    tmp=$(mktemp)
    trap 'rm -f "$tmp"' EXIT
    xauth -f "$auth" nlist "$DISPLAY" | sed 's/^..../ffff/' | xauth -f "$tmp" nmerge -
    test -s "$tmp"
    catalog run --rm --no-deps --user "$(id -u):$(id -g)" -e DISPLAY -e XAUTHORITY=/tmp/display-auth \
        -v "$tmp:/tmp/display-auth:ro" -v "${LOGIN_X11_DIR:-/tmp/.X11-unix}:/tmp/.X11-unix:ro" browser
    ;;
login-browser-wsl)
    : "${DISPLAY:?Не задан DISPLAY. Запустите команду в WSL с работающим WSLg.}"
    number=${DISPLAY#:}
    number=${number%%.*}
    socket_dir=/mnt/wslg/.X11-unix
    if [ ! -S "$socket_dir/X$number" ]; then
        echo "Не найден сокет WSLg для DISPLAY=$DISPLAY. Проверьте графический сеанс WSLg." >&2
        exit 1
    fi
    catalog run --rm --no-deps --user "$(id -u):$(id -g)" -e DISPLAY \
        -v "$socket_dir:/tmp/.X11-unix:ro" browser
    ;;
login-check)
    catalog run --rm --no-deps --user "$(id -u):$(id -g)" \
        -v "$PWD/.local-login/account.json:/run/account.json:ro" \
        -v "$PWD/.local-login/organizer.json:/run/organizer.json:ro" \
        -v "$PWD/.local-login/admin.json:/run/admin.json:ro" browser check
    ;;
esac
