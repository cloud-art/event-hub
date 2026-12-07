#!/bin/sh
# Письма записи через bin/confirmations.php: подтверждения (со ссылкой на трансляцию) и уведомления об отмене
# при спокойном SMTP, задержке SMTP 20–30 с на письмо (toxic latency) и недоступном SMTP в течение DOWN_SECONDS.
# Каждое письмо должно прийти в Mailpit ровно один раз. Нужен поднятый compose.yaml этого каталога
# (переменные PROJECT, MAIL_API_IMAGE, EXPORT_FILE). Код выхода 0 — все проверки прошли.
set -eu
cd "$(dirname "$0")"
down_seconds=${DOWN_SECONDS:-180}
dc() { docker compose -p "$PROJECT" -f compose.yaml "$@"; }
sql() { dc exec -T db psql -XAt -U eventhub_test -d eventhub_test -c "$1"; }
api="http://$(dc port api 8080)"
mail="http://$(dc port mailpit 8025)"
toxi="http://$(dc port smtp 8474)"
log() { printf '%s %s\n' "$(date -u +%H:%M:%S)" "$*"; }
fail() { log "ОШИБКА: $*"; exit 1; }
quote() { python3 -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$1"; }
# Число писем адресату с темой.
count() {
    curl -sS "$mail/api/v1/search?query=$(quote "to:$1")" |
        python3 -c 'import json,sys; print(sum(1 for m in json.load(sys.stdin)["messages"] if m["Subject"]==sys.argv[1]))' "$2"
}
text() {
    id=$(curl -sS "$mail/api/v1/search?query=$(quote "to:$1")" |
        python3 -c 'import json,sys; print([m["ID"] for m in json.load(sys.stdin)["messages"] if m["Subject"]==sys.argv[1]][0])' "$2")
    curl -sS "$mail/api/v1/message/$id" | python3 -c 'import json,sys; print(json.load(sys.stdin)["Text"])'
}
# Ждать первое письмо не дольше $3 с; печатает время ожидания.
await() {
    started=$(date +%s)
    while [ "$(count "$1" "$2")" = 0 ]; do
        [ $(($(date +%s) - started)) -lt "$3" ] || fail "нет письма «$2» для $1 за $3 с"
        sleep 1
    done
    echo $(($(date +%s) - started))
}
account() {
    creds="{\"email\":\"$1\",\"password\":\"тестовый пароль\"}"
    curl -sS -o /dev/null -H 'Content-Type: application/json' -d "$creds" "$api/api/v1/accounts"
    token=$(sql "SELECT pending_token FROM accounts WHERE email='$1'")
    curl -sS -o /dev/null -H 'Content-Type: application/json' -d "{\"token\":\"$token\"}" "$api/api/v1/accounts/confirm-email"
    curl -sS -H 'Content-Type: application/json' -d "$creds" "$api/api/v1/sessions/token" \
        | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])'
}
register() { # register <токен> <событие> <ключ> <email1> <email2>
    body="{\"participants\":[{\"name\":\"Первый\",\"email\":\"$4\",\"mode\":\"online\"},{\"name\":\"Второй\",\"email\":\"$5\",\"mode\":\"online\"}]}"
    code=$(curl -sS -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $1" -H "Idempotency-Key: $3" \
        -H 'Content-Type: application/json' -d "$body" "$api/api/v1/events/$2/registrations")
    [ "$code" = 200 ] || fail "запись $4, $5 на $2: $code"
}
cancel() { # cancel <токен> <событие> <email>
    id=$(sql "SELECT r.id FROM registrations r JOIN registration_groups g ON g.id=r.group_id WHERE g.event_id='$2' AND r.email='$3'")
    code=$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $1" "$api/api/v1/me/events/$2/registrations/$id")
    [ "$code" = 204 ] || fail "отмена $3: $code"
}
toxiproxy() { curl -sS -o /dev/null -w '%{http_code}' -X "$1" -H 'Content-Type: application/json' ${3:+-d "$3"} "$toxi$2"; }

code=$(toxiproxy POST /proxies '{"name":"smtp","listen":"0.0.0.0:1025","upstream":"mailpit:1025","enabled":true}')
[ "$code" = 201 ] || [ "$code" = 409 ] || fail "прокси smtp: $code"
features='{"version":1,"features":[{"name":"free-registration-public","enabled":true,"strategies":[{"name":"default","parameters":{}}]}]}'
sql "INSERT INTO registration_flag_snapshot VALUES(true,'$features') ON CONFLICT(singleton) DO UPDATE SET config=excluded.config" >/dev/null
log "Процесс: $(dc exec -T confirmations sh -c 'tr "\0" " " < /proc/1/cmdline')"
ok='Запись подтверждена'
off='Запись отменена'

# 1. Спокойный SMTP: подтверждения со ссылкой на трансляцию, отмена — участнику и заказчику.
b1=$(account booker1@example.invalid)
register "$b1" reg-online calm-1 calm1a@example.invalid calm1b@example.invalid
log "спокойный SMTP: подтверждение calm1a за $(await calm1a@example.invalid "$ok" 60) с, calm1b за $(await calm1b@example.invalid "$ok" 60) с"
link=$(text calm1a@example.invalid "$ok" | tr -d '\n' | sed -n -E 's~.*Ссылка на трансляцию: https://api\.example\.invalid/api/v1/registration-stream#([0-9a-f]{64}).*~\1~p')
[ -n "$link" ] || fail "в подтверждении нет ссылки на трансляцию"
location=$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' -X POST -d "token=$link" "$api/api/v1/registration-stream")
[ "$location" = '303 https://stream.example.invalid/live' ] || fail "ссылка из письма: $location"
log "ссылка на трансляцию из письма: $location"
cancel "$b1" reg-online calm1b@example.invalid
log "спокойный SMTP: отмена участнику за $(await calm1b@example.invalid "$off" 60) с, заказчику за $(await booker1@example.invalid "$off" 60) с"
location=$(curl -sS -o /dev/null -w '%{http_code}' -X POST -d "token=$(text calm1b@example.invalid "$ok" | tr -d '\n' | sed -n -E 's~.*#([0-9a-f]{64}).*~\1~p')" "$api/api/v1/registration-stream")
[ "$location" = 404 ] || fail "ссылка отменённой записи: $location"

# 2. Медленный SMTP: задержка каждого ответа сервера 4000±1000 мс (20–30 с на письмо).
[ "$(toxiproxy POST /proxies/smtp/toxics '{"name":"slow","type":"latency","stream":"downstream","toxicity":1,"attributes":{"latency":4000,"jitter":1000}}')" = 200 ] ||
    fail "toxic slow не добавлен"
b2=$(account booker2@example.invalid)
started=$(date +%s)
register "$b2" reg-free slow-2 slow2a@example.invalid slow2b@example.invalid
first=$(await slow2a@example.invalid "$ok" 180)
second=$(await slow2b@example.invalid "$ok" 180)
total=$(($(date +%s) - started))
log "медленный SMTP: подтверждения slow2a через $first с, slow2b ещё через $second с (всего $total с)"
[ "$total" -ge 40 ] || fail "задержка SMTP не подействовала ($total с на два письма)"
started=$(date +%s)
cancel "$b2" reg-free slow2a@example.invalid
a=$(await slow2a@example.invalid "$off" 180)
b=$(await booker2@example.invalid "$off" 180)
total=$(($(date +%s) - started))
log "медленный SMTP: отмена участнику через $a с, заказчику ещё через $b с (всего $total с)"
[ "$total" -ge 40 ] || fail "задержка SMTP не подействовала ($total с на два письма)"
toxiproxy DELETE /proxies/smtp/toxics/slow >/dev/null

# 3. Недоступный SMTP несколько минут: попытки не удаются, после включения каждое письмо приходит.
[ "$(toxiproxy POST /proxies/smtp '{"enabled":false}')" = 200 ] || fail "прокси не выключен"
b3=$(account booker3@example.invalid)
register "$b3" reg-free down-3 down3a@example.invalid down3b@example.invalid
cancel "$b3" reg-free down3b@example.invalid
log "недоступный SMTP: ожидание $down_seconds с"
sleep "$down_seconds"
for pair in "down3a@example.invalid|$ok" "down3b@example.invalid|$ok" "down3b@example.invalid|$off" "booker3@example.invalid|$off"; do
    [ "$(count "${pair%%|*}" "${pair#*|}")" = 0 ] || fail "письмо дошло при выключенном SMTP: $pair"
done
errors=$(sql "SELECT count(*) FROM registration_confirmations WHERE sent_at IS NULL AND last_error IS NOT NULL")
attempts=$(sql "SELECT coalesce(sum(attempts),0) FROM registration_confirmations WHERE sent_at IS NULL")
log "недоступный SMTP: неотправленных с ошибкой $errors, попыток $attempts"
[ "$errors" -ge 1 ] || fail "нет записанных ошибок отправки"
[ "$(toxiproxy POST /proxies/smtp '{"enabled":true}')" = 200 ] || fail "прокси не включён"
for pair in "down3a@example.invalid|$ok" "down3b@example.invalid|$off" "booker3@example.invalid|$off"; do
    log "после включения: «${pair#*|}» для ${pair%%|*} за $(await "${pair%%|*}" "${pair#*|}" 180) с"
done
# Подтверждение down3b до отмены не отправлено, после отмены оно снимается и не приходит.

# 4. Повторов нет: ждём дольше интервала повтора (1 минута) и пересчитываем все письма.
sleep 70
for pair in "calm1a@example.invalid|$ok" "calm1b@example.invalid|$ok" "calm1b@example.invalid|$off" "booker1@example.invalid|$off" \
    "slow2a@example.invalid|$ok" "slow2b@example.invalid|$ok" "slow2a@example.invalid|$off" "booker2@example.invalid|$off" \
    "down3a@example.invalid|$ok" "down3b@example.invalid|$off" "booker3@example.invalid|$off"; do
    n=$(count "${pair%%|*}" "${pair#*|}")
    log "писем «${pair#*|}» для ${pair%%|*}: $n"
    [ "$n" = 1 ] || fail "ожидалось ровно одно письмо"
done
n=$(count down3b@example.invalid "$ok")
log "подтверждений для down3b (отменён до доставки): $n"
[ "$n" = 0 ] || fail "подтверждение отменённой записи отправлено"
total=$(curl -sS "$mail/api/v1/messages" | python3 -c 'import json,sys; print(json.load(sys.stdin)["messages_count"])')
log "всего писем в Mailpit: $total"
[ "$total" = 11 ] || fail "ожидалось 11 писем"
pending=$(sql "SELECT count(*) FROM registration_confirmations WHERE sent_at IS NULL AND NOT (delivery_key='confirmation' AND registration_id IN (SELECT id FROM registrations WHERE cancelled_at IS NOT NULL))")
log "неотправленных писем: $pending"
[ "$pending" = 0 ] || fail "остались неотправленные письма"
log "Журнал confirmations:"
dc logs --no-log-prefix confirmations 2>&1 | sort | uniq -c | sed 's/^/    /'
log "Все проверки писем прошли."
