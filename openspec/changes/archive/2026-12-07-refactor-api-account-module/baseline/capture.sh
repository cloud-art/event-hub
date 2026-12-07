#!/bin/sh
# Снимает ответы маршрутов модуля Account: capture.sh <новый-каталог-результата>.
# Нужен поднятый compose.yaml этого каталога (переменные PROJECT и BASELINE_API_IMAGE).
# Случайные значения (токены, срок cookie) заменяются метками, чтобы ответы сравнивались побайтно.
set -eu
cd "$(dirname "$0")"
out=$1
mkdir "$out"
dc() { docker compose -p "$PROJECT" -f compose.yaml "$@"; }
sql() { dc exec -T db psql -XAt -U eventhub_test -d eventhub_test -c "$1"; }
base="http://$(dc port api 8080)"
web=https://web.example.invalid
mask() {
    sed -E -e 's/[0-9a-f]{64}/<hex64>/g' -e 's/expires=[^;]*;/expires=<date>;/' -e 's/Max-Age=[0-9]+/Max-Age=<n>/' \
        -e 's/"expires_in":[0-9]+/"expires_in":<n>/'
}
# Код и заголовки без Date/Host/X-Powered-By — <имя>.head, тело — <имя>.body.
snap() {
    name=$1; shift
    curl -sS -D "$out/$name.head" -o "$out/$name.body" "$@"
    tr -d '\r' < "$out/$name.head" | grep -Eiv '^(date|host|x-powered-by):' | mask > "$out/.tmp"
    mv "$out/.tmp" "$out/$name.head"
    mask < "$out/$name.body" > "$out/.tmp"
    mv "$out/.tmp" "$out/$name.body"
}
cookie_of() {
    curl -sS -D - -o /dev/null -H "Origin: $web" -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/browser" \
        | tr -d '\r' | sed -n -E 's/^set-cookie: __Host-eventhub=([0-9a-f]{64}).*/\1/Ip'
}
access_of() {
    curl -sS -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/token" \
        | python3 -c 'import json,sys; print(json.load(sys.stdin)[sys.argv[1]])' "${1:-access_token}"
}
hex() { printf "$1%.0s" $(seq 64); }
email="baseline-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')@example.invalid"
creds="{\"email\":\"$email\",\"password\":\"тестовый пароль\"}"

# Аккаунты, подтверждение, восстановление, запасная страница подтверждения.
snap accounts-create -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/accounts"
snap accounts-create-400 -H 'Content-Type: application/json' -d '{"email":"bad"}' "$base/api/v1/accounts"
snap accounts-create-get -X GET "$base/api/v1/accounts"
snap confirm-400 -H 'Content-Type: application/json' -d "{\"token\":\"$(hex 0)\"}" "$base/api/v1/accounts/confirm-email"
snap sessions-token-unverified -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/token"
token=$(sql "SELECT pending_token FROM accounts WHERE email='$email'")
snap confirm-204 -H 'Content-Type: application/json' -d "{\"token\":\"$token\"}" "$base/api/v1/accounts/confirm-email"
snap confirm-repeat-400 -H 'Content-Type: application/json' -d "{\"token\":\"$token\"}" "$base/api/v1/accounts/confirm-email"
snap page-302 "$base/confirm-email?lang=en&returnTo=%2Fevents%2Fprint-studio"
snap page-503 -H 'Host: web.example.invalid' "$base/confirm-email"
snap recovery-options -X OPTIONS -H "Origin: $web" "$base/api/v1/accounts/recovery/request"
snap recovery-options-foreign -X OPTIONS -H 'Origin: https://other.example.invalid' "$base/api/v1/accounts/recovery/request"
snap recovery-request -H "Origin: $web" -H 'Content-Type: application/json' -d "{\"email\":\"$email\",\"lang\":\"en\"}" "$base/api/v1/accounts/recovery/request"
snap recovery-request-noorigin -H 'Content-Type: application/json' -d '{"email":"nobody@example.invalid"}' "$base/api/v1/accounts/recovery/request"
snap recovery-request-415 -H "Origin: $web" -d 'email=x' "$base/api/v1/accounts/recovery/request"
snap recovery-request-400 -H 'Content-Type: application/json' -d '{"email":"bad"}' "$base/api/v1/accounts/recovery/request"
snap recovery-reset-400 -H "Origin: $web" -H 'Content-Type: application/json' -d '{"token":"bad","password":"x"}' "$base/api/v1/accounts/recovery/reset"
sql "SELECT count(*), bool_and(pending_token IS NOT NULL), min(lang), min(return_path) FROM account_recovery" > "$out/recovery-rows.txt"

# Сессии браузера.
snap browser-options -X OPTIONS -H "Origin: $web" "$base/api/v1/sessions/browser"
snap browser-refresh-options -X OPTIONS -H "Origin: $web" "$base/api/v1/sessions/browser/refresh"
snap browser-options-foreign -X OPTIONS -H 'Origin: https://other.example.invalid' "$base/api/v1/sessions/browser"
snap browser-login-noorigin -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/browser"
snap browser-login-401 -H "Origin: $web" -H 'Content-Type: application/json' -d "{\"email\":\"$email\",\"password\":\"неверный\"}" "$base/api/v1/sessions/browser"
snap browser-login -H "Origin: $web" -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/browser"
cookie=$(cookie_of)
snap browser-refresh-noorigin -X POST -b "__Host-eventhub=$cookie" "$base/api/v1/sessions/browser/refresh"

# Сессии токенов.
snap token-login-400 -H 'Content-Type: application/json' -d '{"email":"bad"}' "$base/api/v1/sessions/token"
snap token-login-401 -H 'Content-Type: application/json' -d "{\"email\":\"$email\",\"password\":\"неверный\"}" "$base/api/v1/sessions/token"
snap token-login -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/token"
refresh=$(access_of refresh_token)
snap token-refresh-400 -H 'Content-Type: application/json' -d '{}' "$base/api/v1/sessions/token/refresh"
snap token-refresh-401 -H 'Content-Type: application/json' -d "{\"refresh_token\":\"$(hex a)\"}" "$base/api/v1/sessions/token/refresh"
snap token-refresh -H 'Content-Type: application/json' -d "{\"refresh_token\":\"$refresh\"}" "$base/api/v1/sessions/token/refresh"
snap token-refresh-reuse -H 'Content-Type: application/json' -d "{\"refresh_token\":\"$refresh\"}" "$base/api/v1/sessions/token/refresh"
access=$(access_of)

# Кабинет: гость, Bearer, cookie, чужой Origin, OPTIONS.
snap me-guest "$base/api/v1/me/events"
snap me-guest-origin -H "Origin: $web" "$base/api/v1/me/events"
snap me-options -X OPTIONS -H "Origin: $web" "$base/api/v1/me/events"
snap me-options-foreign -X OPTIONS -H 'Origin: https://other.example.invalid' "$base/api/v1/me/events"
snap me-options-noorigin -X OPTIONS "$base/api/v1/me/events"
snap me-event-options -X OPTIONS -H "Origin: $web" "$base/api/v1/me/events/missing-event"
snap me-bearer -H "Authorization: Bearer $access" "$base/api/v1/me/events"
snap me-bearer-origin -H "Origin: $web" -H "Authorization: Bearer $access" "$base/api/v1/me/events"
snap me-bearer-en -H 'Accept-Language: en' -H "Authorization: Bearer $access" "$base/api/v1/me/events"
snap me-bearer-404 -H "Authorization: Bearer $access" "$base/api/v1/me/events/missing-event"
snap me-bearer-malformed -H 'Authorization: Bearer xyz' "$base/api/v1/me/events"
snap me-bearer-unknown -H "Authorization: Bearer $(hex b)" "$base/api/v1/me/events"
snap me-cookie -H "Origin: $web" -b "__Host-eventhub=$cookie" "$base/api/v1/me/events"
snap me-cookie-noorigin -b "__Host-eventhub=$cookie" "$base/api/v1/me/events"
snap me-cookie-foreign -H 'Origin: https://other.example.invalid' -b "__Host-eventhub=$cookie" "$base/api/v1/me/events"
snap me-cookie-404 -H "Origin: $web" -b "__Host-eventhub=$cookie" "$base/api/v1/me/events/missing-event"
snap me-cookie-unknown -H "Origin: $web" -b "__Host-eventhub=$(hex c)" "$base/api/v1/me/events"

# Просроченный токен доступа и истёкшая сессия cookie.
sql "UPDATE account_sessions SET access_until=clock_timestamp() WHERE client='token'" >/dev/null
snap me-bearer-expired -H "Authorization: Bearer $access" "$base/api/v1/me/events"
snap token-logout-expired -X DELETE -H "Authorization: Bearer $access" "$base/api/v1/sessions/token"
sql "UPDATE account_sessions SET expires_at=clock_timestamp() WHERE client='browser'" >/dev/null
snap me-cookie-expired -H "Origin: $web" -b "__Host-eventhub=$cookie" "$base/api/v1/me/events"
snap browser-refresh-expired -X POST -H "Origin: $web" -b "__Host-eventhub=$cookie" "$base/api/v1/sessions/browser/refresh"

# Выход: новые токен и cookie.
access=$(access_of)
snap token-logout -X DELETE -H "Authorization: Bearer $access" "$base/api/v1/sessions/token"
snap token-logout-repeat -X DELETE -H "Authorization: Bearer $access" "$base/api/v1/sessions/token"
snap token-logout-malformed -X DELETE -H 'Authorization: Basic x' "$base/api/v1/sessions/token"
cookie=$(cookie_of)
snap browser-refresh -X POST -H "Origin: $web" -b "__Host-eventhub=$cookie" "$base/api/v1/sessions/browser/refresh"
snap browser-logout-noorigin -X DELETE -b "__Host-eventhub=$cookie" "$base/api/v1/sessions/browser"
snap browser-logout -X DELETE -H "Origin: $web" -b "__Host-eventhub=$cookie" "$base/api/v1/sessions/browser"
sql "SELECT client, count(*) FROM account_sessions GROUP BY client ORDER BY client" > "$out/sessions-left.txt"
access=$(access_of)

# Остановленная БД: OPTIONS и отказы до обращения к БД от неё не зависят, остальное — 500 без параметров.
# БД в tmpfs: после остановки данные теряются, стенд для повторного снятия пересоздаётся.
dc stop db >/dev/null 2>&1
snap down-me-options -X OPTIONS -H "Origin: $web" "$base/api/v1/me/events"
snap down-me-guest "$base/api/v1/me/events"
snap down-me-cookie-noorigin -b "__Host-eventhub=$cookie" "$base/api/v1/me/events"
snap down-me-bearer -H "Authorization: Bearer $access" "$base/api/v1/me/events"
snap down-browser-options -X OPTIONS -H "Origin: $web" "$base/api/v1/sessions/browser"
snap down-browser-noorigin -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/browser"
snap down-browser-login -H "Origin: $web" -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/browser"
snap down-recovery-options -X OPTIONS -H "Origin: $web" "$base/api/v1/accounts/recovery/request"
snap down-recovery-415 -H "Origin: $web" -d 'email=x' "$base/api/v1/accounts/recovery/request"
snap down-page-302 "$base/confirm-email"
snap down-accounts-create -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/accounts"
dc start db >/dev/null 2>&1
