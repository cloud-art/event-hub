#!/bin/sh
# Письма подтверждения адреса и восстановления доступа через bin/account-mail.php (LoopCommand):
# спокойный SMTP, медленный SMTP (toxic latency, как slow в product-test) и недоступный SMTP.
# Каждое письмо должно прийти в Mailpit ровно один раз. Нужен поднятый compose.yaml этого каталога
# (переменные PROJECT и MAIL_API_IMAGE). Код выхода 0 — все проверки прошли.
set -eu
cd "$(dirname "$0")"
dc() { docker compose -p "$PROJECT" -f compose.yaml "$@"; }
api="http://$(dc port api 8080)"
mail="http://$(dc port mailpit 8025)"
toxi="http://$(dc port smtp 8474)"
web=https://web.example.invalid
run=$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')
log() { printf '%s %s\n' "$(date -u +%H:%M:%S)" "$*"; }
fail() { log "ОШИБКА: $*"; exit 1; }
post() { curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -H "Origin: $web" -d "$2" "$api/api/v1/$1"; }
# Число писем адресату с темой.
count() {
    curl -sS "$mail/api/v1/search?query=$(python3 -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "to:$1")" |
        python3 -c 'import json,sys; print(sum(1 for m in json.load(sys.stdin)["messages"] if m["Subject"]==sys.argv[1]))' "$2"
}
# Текст единственного письма адресату с темой.
text() {
    id=$(curl -sS "$mail/api/v1/search?query=$(python3 -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "to:$1")" |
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
token_of() { text "$1" "$2" | tr -d '\n' | sed -n -E "s/.*$3([0-9a-f]{64}).*/\1/p"; }
account() {
    [ "$(post accounts "{\"email\":\"$1\",\"password\":\"тестовый пароль\",\"lang\":\"$2\"}")" = 202 ] || fail "создание $1"
}
confirm() {
    token=$(token_of "$1" "$2" '#')
    [ -n "$token" ] || fail "в письме $1 нет ссылки подтверждения"
    [ "$(post accounts/confirm-email "{\"token\":\"$token\"}")" = 204 ] || fail "подтверждение $1 по ссылке из письма"
}
recover() {
    [ "$(post accounts/recovery/request "{\"email\":\"$1\",\"lang\":\"$2\"}")" = 202 ] || fail "запрос восстановления $1"
}
reset() {
    token=$(token_of "$1" "$2" '#token=')
    [ -n "$token" ] || fail "в письме $1 нет ссылки восстановления"
    [ "$(post accounts/recovery/reset "{\"token\":\"$token\",\"password\":\"новый пароль\"}")" = 204 ] || fail "смена пароля $1 по ссылке из письма"
}
login() {
    [ "$(post sessions/token "{\"email\":\"$1\",\"password\":\"новый пароль\"}")" = 200 ] || fail "вход $1 с новым паролем"
}
toxiproxy() { curl -sS -o /dev/null -w '%{http_code}' -X "$1" -H 'Content-Type: application/json' ${3:+-d "$3"} "$toxi$2"; }

code=$(toxiproxy POST /proxies '{"name":"smtp","listen":"0.0.0.0:1025","upstream":"mailpit:1025","enabled":true}')
[ "$code" = 201 ] || [ "$code" = 409 ] || fail "прокси smtp: $code"
log "Процесс: $(dc exec -T account-mail sh -c 'tr "\0" " " < /proc/1/cmdline')"

# 1. Спокойный SMTP: подтверждение (RU) и восстановление (EN).
calm="calm-$run@example.invalid"
account "$calm" ru
log "спокойный SMTP: подтверждение $calm за $(await "$calm" 'Подтвердите email' 60) с"
confirm "$calm" 'Подтвердите email'
recover "$calm" en
log "спокойный SMTP: восстановление $calm за $(await "$calm" 'Reset your password' 60) с"
reset "$calm" 'Reset your password'
login "$calm"

# 2. Медленный SMTP: задержка каждого ответа сервера 3500±1000 мс для всех соединений.
[ "$(toxiproxy POST /proxies/smtp/toxics '{"name":"slow","type":"latency","stream":"downstream","toxicity":1,"attributes":{"latency":3500,"jitter":1000}}')" = 200 ] ||
    fail "toxic slow не добавлен"
slow="slow-$run@example.invalid"
account "$slow" en
wait=$(await "$slow" 'Verify your email' 120)
log "медленный SMTP: подтверждение $slow за $wait с"
[ "$wait" -ge 10 ] || fail "задержка SMTP не подействовала ($wait с)"
confirm "$slow" 'Verify your email'
recover "$slow" ru
wait=$(await "$slow" 'Восстановление пароля' 120)
log "медленный SMTP: восстановление $slow за $wait с"
[ "$wait" -ge 10 ] || fail "задержка SMTP не подействовала ($wait с)"
reset "$slow" 'Восстановление пароля'
login "$slow"
toxiproxy DELETE /proxies/smtp/toxics/slow >/dev/null

# 3. Недоступный SMTP: попытка не удаётся, повтор через минуту после включения прокси.
down="down-$run@example.invalid"
[ "$(toxiproxy POST /proxies/smtp '{"enabled":false}')" = 200 ] || fail "прокси не выключен"
account "$down" ru
sleep 8
[ "$(count "$down" 'Подтвердите email')" = 0 ] || fail "письмо дошло при выключенном SMTP"
[ "$(toxiproxy POST /proxies/smtp '{"enabled":true}')" = 200 ] || fail "прокси не включён"
log "недоступный SMTP: подтверждение $down после включения за $(await "$down" 'Подтвердите email' 120) с"
confirm "$down" 'Подтвердите email'

# 4. Повторов нет: ждём дольше интервала повтора (1 минута) и пересчитываем все письма.
sleep 65
for pair in "$calm|Подтвердите email" "$calm|Reset your password" "$slow|Verify your email" "$slow|Восстановление пароля" \
    "$down|Подтвердите email"; do
    n=$(count "${pair%%|*}" "${pair#*|}")
    log "писем «${pair#*|}» для ${pair%%|*}: $n"
    [ "$n" = 1 ] || fail "ожидалось ровно одно письмо"
done
total=$(curl -sS "$mail/api/v1/messages" | python3 -c 'import json,sys; print(json.load(sys.stdin)["messages_count"])')
log "всего писем в Mailpit: $total"
[ "$total" = 5 ] || fail "ожидалось 5 писем"
pending=$(dc exec -T db psql -XAt -U eventhub_test -d eventhub_test -c \
    "SELECT (SELECT count(*) FROM accounts WHERE pending_token IS NOT NULL)+(SELECT count(*) FROM account_recovery WHERE pending_token IS NOT NULL)")
log "неотправленных токенов: $pending"
[ "$pending" = 0 ] || fail "остались неотправленные письма"
log "Журнал account-mail:"
dc logs --no-log-prefix account-mail 2>&1 | sed 's/^/    /'
log "Все проверки писем прошли."
