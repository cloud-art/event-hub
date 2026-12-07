#!/bin/sh
# Снимает ответы публичных маршрутов: capture.sh <каталог-результата>.
# Нужен поднятый compose.yaml этого каталога (переменные PROJECT и BASELINE_API_IMAGE).
set -eu
cd "$(dirname "$0")"
out=$1
mkdir -p "$out"
dc() { docker compose -p "$PROJECT" -f compose.yaml "$@"; }
base="http://$(dc port api 8080)"
# Код, заголовки без Date и тело ответа.
snap() {
    name=$1; shift
    curl -sS -D - -o "$out/$name.body" "$@" | tr -d '\r' | grep -Eiv '^(date|host):' > "$out/$name.head"
}
snap events "$base/api/v1/events"
snap events-en -H 'Accept-Language: en' "$base/api/v1/events"
python3 -c 'import json,sys; [print(e["id"]) for e in json.load(open(sys.argv[1]))]' "$out/events.body" > "$out/ids.txt"
for id in $(cat "$out/ids.txt"); do
    snap "event-$id" "$base/api/v1/events/$id"
    snap "availability-$id" "$base/api/v1/events/$id/availability"
done
snap event-missing "$base/api/v1/events/missing-event"
snap availability-missing "$base/api/v1/events/missing-event/availability"
snap me-events-401 "$base/api/v1/me/events"
snap me-event-401 "$base/api/v1/me/events/missing-event"
# 404 кабинета: аккаунт создаётся через API, токен подтверждения читается из тестовой БД.
email="baseline-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')@example.invalid"
creds="{\"email\":\"$email\",\"password\":\"тестовый пароль\"}"
curl -sS -o /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/accounts" > "$out/account-create.code"
token=$(dc exec -T db psql -XAt -U eventhub_test -d eventhub_test -c "SELECT pending_token FROM accounts WHERE email='$email'")
curl -sS -o /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' -d "{\"token\":\"$token\"}" "$base/api/v1/accounts/confirm-email" > "$out/account-confirm.code"
bearer=$(curl -sS -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/token" | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])')
snap me-events-empty -H "Authorization: Bearer $bearer" "$base/api/v1/me/events"
snap me-event-404 -H "Authorization: Bearer $bearer" "$base/api/v1/me/events/missing-event"
# Вебхук без GATEWAY_SECRET в окружении API.
snap webhook-503 -X POST -H 'Content-Type: application/json' -d '{}' "$base/webhooks/gateway"
# Недоступная БД: ответ не должен раскрывать параметры подключения.
# БД в tmpfs: после остановки данные теряются, стенд для повторного снятия пересоздаётся.
dc stop db >/dev/null 2>&1
snap events-db-down "$base/api/v1/events"
snap availability-db-down "$base/api/v1/events/print-studio/availability"
dc start db >/dev/null 2>&1
rm -f "$out/ids.txt"
