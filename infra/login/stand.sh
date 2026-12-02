#!/bin/sh
set -eu
export BITRIX_PROJECT=${LOGIN_PROJECT:-eventhub-login}-bx
export BITRIX_CONTENT_NETWORK=$BITRIX_PROJECT-content
export BITRIX_PORT=${LOGIN_CMS_PORT:-9182}
export BITRIX_API_PORT=${LOGIN_API_PORT:-9180} BITRIX_WEB_PORT=${LOGIN_WEB_PORT:-3181}
export API_PORT=$BITRIX_API_PORT WEB_PORT=$BITRIX_WEB_PORT
export ACCOUNT_WEB_ORIGIN=https://web.eventhub.test ACCOUNT_API_ORIGIN=https://api.eventhub.test
catalog() {
    ${COMPOSE:-docker compose} -p "$BITRIX_PROJECT-catalog" -f compose.yaml -f compose.bitrix-catalog.yaml -f infra/login/compose.yaml "$@"
}
case "$1" in
login-up)
    if [ ! -s apps/bitrix/.local/settings.env ] && [ "${BITRIX_ACCEPT_LICENSE:-}" != 1 ]; then
        echo 'Для первой установки требуется принятие условий демоверсии Битрикса.' >&2
        exit 1
    fi
    sh infra/prepare-doubles.sh
    umask 077
    mkdir -p .local-login
    if [ ! -d .local-login/tls ]; then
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
    catalog up -d --build sync api web proxy mailpit smtp account-mail participant-exports
    catalog build browser prepare
    ids=$(catalog run -T --rm --no-deps --user "$(id -u):$(id -g)" prepare)
    organizer=${ids% *}
    admin=${ids#* }
    case "$organizer:$admin" in *[!0-9:]*|:*|*:) echo 'Подготовка не вернула ID сотрудников.' >&2; exit 1;; esac
    test "$organizer" != "$admin" || exit 1
    ${COMPOSE:-docker compose} -p "$BITRIX_PROJECT" --env-file apps/bitrix/.local/settings.env -f apps/bitrix/compose.yaml \
        exec -T -e REVIEW_ORGANIZER_ID="$organizer" cms php83 -d short_open_tag=On < infra/login/assign-organizer.php
    catalog exec -T api php bin/staff-role.php grant "$organizer" organizer
    catalog exec -T api php bin/staff-role.php grant "$admin" admin
    catalog exec -T api php -r '
        require "vendor/autoload.php";
        $access = new App\Organizer\Participants(new PDO(getenv("DB_DSN"),getenv("DB_USER"),getenv("DB_PASSWORD")));
        $deadline = time()+60;
        do {
            if (array_column($access->events((int)$argv[1]),"id") === ["print-studio"]) exit(0);
            sleep(1);
        } while (time()<$deadline);
        fwrite(STDERR,"Не подтверждено назначение из Битрикса.\n"); exit(1);' "$organizer"
    echo 'Реквизиты: .local-login/account.json, organizer.json и admin.json в том же каталоге. Для входа выполните make login-browser.'
    ;;
login-down)
    catalog --profile account-mail down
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
login-check)
    catalog run --rm --no-deps --user "$(id -u):$(id -g)" \
        -v "$PWD/.local-login/account.json:/run/account.json:ro" \
        -v "$PWD/.local-login/organizer.json:/run/organizer.json:ro" \
        -v "$PWD/.local-login/admin.json:/run/admin.json:ro" browser check
    ;;
esac
