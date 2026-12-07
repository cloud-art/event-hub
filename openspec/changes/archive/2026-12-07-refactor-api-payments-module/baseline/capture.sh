#!/bin/sh
# Снимает ответы и денежные итоги платёжного модуля: capture.sh <новый-каталог-результата>.
# Нужен поднятый compose.yaml этого каталога (переменные PROJECT, BASELINE_API_IMAGE, BASELINE_DOUBLES_IMAGE, EXPORT_FILE).
# Сбои двойника задаются детерминированно (доли 0 или 1) через /_admin/chaos. Код, заголовки (без Date/Host/X-Powered-By)
# и тело ответа — <имя>.head/<имя>.body; выборки БД, итоги шлюза и Mailpit — *.txt. UUID заменяются метками <uuid-N>
# по порядку первого появления, чтобы ответы до и после изменений сравнивались побайтно. Времена в журнал capture.log.
set -eu
cd "$(dirname "$0")"
out=$1
mkdir "$out"
dc() { docker compose -p "$PROJECT" -f compose.yaml "$@"; }
sql() { dc exec -T db psql -XAt -U eventhub_test -d eventhub_test -c "$1"; }
base="http://$(dc port api 8080)"
nopay="http://$(dc port api-nopay 8080)"
gw="http://$(dc port gateway 8080)"
mail="http://$(dc port mailpit 8025)"
web=https://web.example.invalid
secret=baseline-gateway-secret
log() { printf '%s %s\n' "$(date +%T)" "$*" >> "$out/capture.log"; }
mask() { sed -E -e 's/[0-9a-f]{64}/<hex64>/g'; }
snap() {
    name=$1; shift
    echo "$name" >> "$out/.order"
    curl -sS -D "$out/$name.head" -o "$out/$name.body" "$@"
    tr -d '\r' < "$out/$name.head" | grep -Eiv '^(date|host|x-powered-by):' | mask > "$out/.tmp"
    mv "$out/.tmp" "$out/$name.head"
    mask < "$out/$name.body" > "$out/.tmp"
    mv "$out/.tmp" "$out/$name.body"
    log "$name $(head -1 "$out/$name.head")"
}
text() { echo "$1" >> "$out/.order"; cat > "$out/$1.txt"; }
chaos() { curl -sS -o /dev/null -X PUT -H 'Content-Type: application/json' -d "$1" "$gw/_admin/chaos"; log "chaos $1"; }
calm='{"error_rate":0,"timeout_rate":0,"timeout_commit_rate":0,"webhook_duplicate_rate":0,"webhook_late_rate":0}'
account() {
    creds="{\"email\":\"$1\",\"password\":\"тестовый пароль\"}"
    curl -sS -o /dev/null -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/accounts"
    token=$(sql "SELECT pending_token FROM accounts WHERE email='$1'")
    curl -sS -o /dev/null -H 'Content-Type: application/json' -d "{\"token\":\"$token\"}" "$base/api/v1/accounts/confirm-email"
    curl -sS -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/token" \
        | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])'
}
# Ожидание условия SQL (результат 't') не дольше $2 секунд; иначе ошибка.
wait_sql() {
    deadline=$(( $(date +%s) + $2 ))
    until [ "$(sql "$1")" = t ]; do
        [ "$(date +%s)" -lt "$deadline" ] || { log "timeout: $1"; echo "Не дождались: $1" >&2; exit 1; }
        sleep 1
    done
    log "ok: $1"
}
counts() {
    sql "SELECT 'holds', count(*) FROM paid_hold_requests UNION ALL SELECT 'attempts', count(*) FROM paid_payment_attempts
        UNION ALL SELECT 'attempts_with_id', count(*) FROM paid_payment_attempts WHERE gateway_payment_id IS NOT NULL
        UNION ALL SELECT 'captured', count(*) FROM paid_payment_attempts WHERE captured_at IS NOT NULL
        UNION ALL SELECT 'nonpayment', count(*) FROM paid_payment_attempts WHERE nonpayment_confirmed_at IS NOT NULL
        UNION ALL SELECT 'withdrawn', count(*) FROM paid_hold_requests WHERE withdrawal_requested_at IS NOT NULL
        UNION ALL SELECT 'groups', count(*) FROM registration_groups UNION ALL SELECT 'registrations', count(*) FROM registrations
        UNION ALL SELECT 'cancelled', count(*) FROM registrations WHERE cancelled_at IS NOT NULL
        UNION ALL SELECT 'seats', count(*) FROM seat_allocations
        UNION ALL SELECT 'seats_held', count(*) FROM seat_allocations WHERE expires_at IS NOT NULL
        UNION ALL SELECT 'notifications', count(*) FROM gateway_notifications
        UNION ALL SELECT 'refunds', count(*) FROM payment_refunds
        UNION ALL SELECT 'refunds_done', count(*) FROM payment_refunds WHERE refund_id IS NOT NULL
        UNION ALL SELECT 'refund_mails', count(*) FROM payment_refunds WHERE mail_sent_at IS NOT NULL
        UNION ALL SELECT 'notices', count(*) FROM registration_confirmations" | text "$1"
}
# Итог двойника: число платежей и возвратов, платежи по брони (order_id) и их статусы.
gateway() {
    curl -sS "$gw/_admin/state" | python3 -c '
import json, sys
s = json.load(sys.stdin)
pays = sorted(s["payments"].values(), key=lambda p: p["created_at"])
refs = sorted(s["refunds"].values(), key=lambda r: r["created_at"])
print("payments_total", len(pays))
print("refunds_total", len(refs))
orders = {}
for p in pays:
    orders.setdefault(p["metadata"].get("order_id"), []).append(p)
for order, ps in orders.items():
    print("order", order, "payments", len(ps), "statuses", ",".join(p["status"] for p in ps),
          "amounts", ",".join(str(p["amount"]) for p in ps), "refunded", ",".join(str(p["refunded"]) for p in ps))
for r in refs:
    print("refund payment", r["payment_id"], "amount", r["amount"], "status", r["status"])
' | text "$1"
}
mails() {
    curl -sS "$mail/api/v1/messages?limit=200" | python3 -c '
import json, sys
m = json.load(sys.stdin)["messages"]
rows = sorted("%s | %s" % (",".join(t["Address"] for t in x["To"]), x["Subject"]) for x in m)
print("total", len(rows))
print("\n".join(rows))
' | text "$1"
}
co() { # co <имя> <адрес-API> <токен> <мероприятие> <ключ> <тело> [curl...]
    name=$1 url=$2 tok=$3 event=$4 key=$5 body=$6; shift 6
    snap "$name" -H "Authorization: Bearer $tok" -H "Idempotency-Key: $key" -H 'Content-Type: application/json' -d "$body" "$@" \
        "$url/api/v1/events/$event/paid-checkout"
}
json='Accept: application/vnd.eventhub.checkout+json'
one() { printf '{"participants":[{"name":"%s","email":"%s","mode":"hall"}]}' "$1" "$2"; }
hold() { sql "SELECT h.hold_id FROM paid_hold_requests h JOIN accounts a ON a.id::text=h.booker_id WHERE a.email='$1' AND h.command_key='$2'"; }
payment() { sql "SELECT gateway_payment_id FROM paid_payment_attempts WHERE hold_id='$1'"; }
withdraw() { # withdraw <имя> <токен> <мероприятие> <бронь> [запрос] [curl...]
    name=$1 tok=$2 event=$3 h=$4 query=${5:-}; shift 4; [ $# -eq 0 ] || shift
    snap "$name" -X DELETE -H "Authorization: Bearer $tok" "$@" "$base/api/v1/me/events/$event/holds/$h$query"
}
# Подписанное уведомление: webhook <имя> <адрес-API> <файл-тела> [подпись|none|two] [ID-заголовка]
webhook() {
    name=$1 url=$2 file=$3 sig=${4:-good} header=${5:-}
    [ -n "$header" ] || header=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$file")
    good="sha256=$(python3 -c 'import hmac,hashlib,sys; print(hmac.new(sys.argv[1].encode(), open(sys.argv[2],"rb").read(), hashlib.sha256).hexdigest())' "$secret" "$file")"
    case $sig in
        good) set -- -H "X-Gateway-Signature: $good" ;;
        bad) set -- -H "X-Gateway-Signature: sha256=$(printf '0%.0s' $(seq 64))" ;;
        none) set -- ;;
        two) set -- -H "X-Gateway-Signature: $good" -H "X-Gateway-Signature: $good" ;;
    esac
    snap "$name" -X POST -H 'Content-Type: application/json' -H "X-Gateway-Event-Id: $header" "$@" --data-binary "@$file" "$url/webhooks/gateway"
}

chaos "$calm"
p1=$(account payer1@example.invalid)
p2=$(account payer2@example.invalid)
p3=$(account payer3@example.invalid)
p4=$(account payer4@example.invalid)
p5=$(account payer5@example.invalid)
p6=$(account payer6@example.invalid)
features='{"version":1,"features":[{"name":"paid-registration-public","enabled":true,"strategies":[{"name":"default","parameters":{}}]}]}'
sql "INSERT INTO registration_flag_snapshot VALUES(true,'$features') ON CONFLICT(singleton) DO UPDATE SET config=excluded.config" >/dev/null
counts counts-start

# 1. Оформление при спокойном шлюзе: 200 awaiting_payment, повтор, вариант checkout+json, 503 без шлюза, конфликт ключа.
two='{"participants":[{"name":"Плательщик","email":"payer1@example.invalid","mode":"hall"},{"name":"Коллега","email":"colleague@example.invalid","mode":"hall"}]}'
co co-200 "$base" "$p1" pay-a k1 "$two"
co co-200-repeat "$base" "$p1" pay-a k1 "$two"
co co-409-key-conflict "$base" "$p1" pay-a k1 "$(one Другой other@example.invalid)"
co co-json-200 "$base" "$p2" pay-b k2 "$(one Второй payer2@example.invalid)" -H "$json"
co co-json-200-repeat "$base" "$p2" pay-b k2 "$(one Второй payer2@example.invalid)" -H "$json"
co co-503 "$nopay" "$p3" pay-a k3 "$(one Третий payer3@example.invalid)"
co co-json-503 "$nopay" "$p3" pay-a k3 "$(one Третий payer3@example.invalid)" -H "$json"
snap co-options -X OPTIONS -H "Origin: $web" "$base/api/v1/events/pay-a/paid-checkout"
counts counts-after-checkout
gateway gateway-after-checkout

# 2. Таймаут создания платежа: шлюз создал платёж и не ответил / не создал и не ответил. Ответ 202, сверка
# повторяет POST с тем же Idempotency-Key, у двойника ровно один платёж на бронь.
chaos '{"timeout_rate":1,"timeout_commit_rate":1}'
co co-timeout-commit-202 "$base" "$p3" pay-c k4 "$(one Третий payer3@example.invalid)"
co co-json-timeout-commit-202 "$base" "$p4" pay-c k5 "$(one Четвёртый payer4@example.invalid)" -H "$json"
chaos '{"timeout_rate":1,"timeout_commit_rate":0}'
co co-timeout-nocommit-202 "$base" "$p5" pay-c k6 "$(one Пятый payer5@example.invalid)"
gateway gateway-during-timeout
chaos "$calm"
counts counts-during-timeout
wait_sql "SELECT count(*)=5 FROM paid_payment_attempts WHERE gateway_payment_id IS NOT NULL" 180
co co-timeout-commit-after "$base" "$p3" pay-c k4 "$(one Третий payer3@example.invalid)"
co co-json-timeout-commit-after "$base" "$p4" pay-c k5 "$(one Четвёртый payer4@example.invalid)" -H "$json"
co co-timeout-nocommit-after "$base" "$p5" pay-c k6 "$(one Пятый payer5@example.invalid)" -H "$json"
gateway gateway-after-timeout

# 3. Оплата с опоздавшим (30–40 с) и повторным уведомлением: одна группа, повтор не меняет результат.
chaos '{"webhook_duplicate_rate":1,"webhook_late_rate":1}'
h1=$(hold payer1@example.invalid k1)
h3=$(hold payer3@example.invalid k4)
curl -sS -o /dev/null -X POST -u "eventhub-shop:$secret" "$gw/v1/test/payments/$(payment "$h1")/succeed"
curl -sS -o /dev/null -X POST -u "eventhub-shop:$secret" "$gw/v1/test/payments/$(payment "$h3")/succeed"
chaos "$calm"
wait_sql "SELECT count(*)=2 FROM registration_groups" 90
# Обе копии каждого уведомления доставлены (дубликат приходит в пределах 40 с).
deadline=$(( $(date +%s) + 90 ))
until [ "$(curl -sS "$gw/_admin/deliveries" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)))')" -ge 4 ]; do
    [ "$(date +%s)" -lt "$deadline" ] || { echo 'Не дождались доставки уведомлений' >&2; exit 1; }
    sleep 1
done
wait_sql "SELECT count(*)=0 FROM gateway_notifications WHERE outcome IS NULL" 30
curl -sS "$gw/_admin/deliveries" | python3 -c '
import json, sys
ds = json.load(sys.stdin)
print("objects", len({d["object_id"] for d in ds}), "events", len({d["event_id"] for d in ds}), "deliveries", len(ds))
for row in sorted((d["event"], d["copy"], d["attempt"], d["status"], d["ok"]) for d in ds):
    print(*row)
' | text deliveries-after-pay
curl -sS "$gw/_admin/deliveries" | python3 -c '
import json, sys
print("\n".join("%s %s %d ms" % (d["copy"], d["status"], d["ms"]) for d in json.load(sys.stdin)))' >> "$out/capture.log"
sql "SELECT outcome, count(*) FROM gateway_notifications GROUP BY 1 ORDER BY 1" | text notifications-after-pay
co co-after-pay "$base" "$p1" pay-a k1 "$two"
co co-json-after-pay "$base" "$p3" pay-c k4 "$(one Третий payer3@example.invalid)" -H "$json"
counts counts-after-pay

# 4. Приём уведомления: 204, повтор 204, повтор с другим регистром UUID 204, изменённый повтор 409,
# неверная, отсутствующая и двойная подпись 403, ошибки формата 400, без секрета 503.
dir=$(mktemp -d)
note() { # note <файл> <id> <payment> <order> <сумма>
    printf '{"id":"%s","type":"notification","event":"payment.succeeded","created_at":"2026-12-07T10:00:00.000Z","object":{"id":"%s","status":"succeeded","paid":true,"amount":{"value":"%s","currency":"RUB"},"captured_at":"2026-12-07T10:00:00.000Z","metadata":{"order_id":"%s"}}}' "$2" "$3" "$5" "$4" > "$1"
}
E=7c0e5b1a-0000-4000-8000-00000000e001 P=7c0e5b1a-0000-4000-8000-00000000a001 O=7c0e5b1a-0000-4000-8000-00000000b001
note "$dir/n.json" "$E" "$P" "$O" 1.00
note "$dir/upper.json" "$(echo "$E" | tr a-f A-F)" "$(echo "$P" | tr a-f A-F)" "$(echo "$O" | tr a-f A-F)" 1.00
note "$dir/changed.json" "$E" "$P" "$O" 2.00
E2=7c0e5b1a-0000-4000-8000-00000000e002
note "$dir/n2.json" "$E2" "$P" "$O" 1.00
printf '{"id":"%s","type":"other","event":"payment.succeeded","object":{}}' "$E2" > "$dir/type.json"
printf '{"id":' > "$dir/broken.json"
webhook wh-204 "$base" "$dir/n.json"
webhook wh-repeat-204 "$base" "$dir/n.json"
webhook wh-case-204 "$base" "$dir/upper.json"
webhook wh-changed-409 "$base" "$dir/changed.json"
webhook wh-badsig-403 "$base" "$dir/n2.json" bad
webhook wh-nosig-403 "$base" "$dir/n2.json" none
webhook wh-twosig-403 "$base" "$dir/n2.json" two
webhook wh-header-mismatch-400 "$base" "$dir/n2.json" good "$E"
webhook wh-type-400 "$base" "$dir/type.json"
webhook wh-broken-400 "$base" "$dir/broken.json" good "$E2"
webhook wh-nosecret-503 "$nopay" "$dir/n2.json"
rm -r "$dir"
wait_sql "SELECT count(*)=0 FROM gateway_notifications WHERE outcome IS NULL" 30
sql "SELECT event_id, outcome FROM gateway_notifications WHERE event_id::text LIKE '7c0e5b1a-%' ORDER BY 1" | text notifications-probes

# 5. Отказ от брони: шлюз ответил ошибкой (результат неизвестен), ожидание оплаты, 404, гость, OPTIONS.
chaos '{"error_rate":1}'
co co-gateway-error-202 "$base" "$p6" pay-b k7 "$(one Шестой payer6@example.invalid)"
h6=$(hold payer6@example.invalid k7)
withdraw w-confirm-409 "$p6" pay-b "$h6"
withdraw w-accepted-202 "$p6" pay-b "$h6" '?acceptedPaidOutcome=cancel_full_refund'
withdraw w-accepted-repeat-202 "$p6" pay-b "$h6" '?acceptedPaidOutcome=cancel_full_refund'
chaos "$calm"
h2=$(hold payer2@example.invalid k2)
withdraw w-awaiting-409 "$p2" pay-b "$h2"
withdraw w-awaiting-wrong-409 "$p2" pay-b "$h2" '?acceptedPaidOutcome=cancel_no_refund'
withdraw w-awaiting-accepted-202 "$p2" pay-b "$h2" '?acceptedPaidOutcome=cancel_full_refund'
withdraw w-unknown-404 "$p2" pay-b 00000000-0000-4000-8000-000000000000
withdraw w-foreign-404 "$p1" pay-b "$h2"
snap w-guest -X DELETE "$base/api/v1/me/events/pay-b/holds/$h2"
snap w-options -X OPTIONS -H "Origin: $web" "$base/api/v1/me/events/pay-b/holds/$h2"
snap w-options-foreign -X OPTIONS -H 'Origin: https://other.example.invalid' "$base/api/v1/me/events/pay-b/holds/$h2"
counts counts-after-withdraw
gateway gateway-after-withdraw

# 6. Отмена одного участия оплаченной группы и отказ от оплаченной брони при таймауте возврата
# (шлюз фиксирует возврат и не отвечает): повтор тем же ключом, один возврат на операцию, одно письмо.
chaos '{"timeout_rate":1,"timeout_commit_rate":1}'
mate=$(sql "SELECT id FROM registrations WHERE email='colleague@example.invalid'")
snap c-204 -X DELETE -H "Authorization: Bearer $p1" "$base/api/v1/me/events/pay-a/registrations/$mate"
snap c-repeat-204 -X DELETE -H "Authorization: Bearer $p1" "$base/api/v1/me/events/pay-a/registrations/$mate"
withdraw w-paid-409 "$p3" pay-c "$h3"
withdraw w-paid-accepted-204 "$p3" pay-c "$h3" '?acceptedPaidOutcome=cancel_full_refund'
withdraw w-paid-repeat "$p3" pay-c "$h3" '?acceptedPaidOutcome=cancel_full_refund'
wait_sql "SELECT count(*)=2 FROM payment_refunds WHERE available_at > now()" 30
sleep 8
gateway gateway-during-refund-timeout
chaos "$calm"
wait_sql "SELECT count(*)=2 FROM payment_refunds WHERE refund_id IS NOT NULL AND mail_sent_at IS NOT NULL" 200
# Письма подтверждений и отмен доставляет confirmations; ждём, пока очередь опустеет.
wait_sql "SELECT count(*)=0 FROM registration_confirmations WHERE sent_at IS NULL" 120
sleep 3
counts counts-end
gateway gateway-end
mails mail-end
snap me-events-payer1 -H "Authorization: Bearer $p1" "$base/api/v1/me/events"
snap me-events-payer3 -H "Authorization: Bearer $p3" "$base/api/v1/me/events"
snap availability-end-pay-a "$base/api/v1/events/pay-a/availability"
snap availability-end-pay-c "$base/api/v1/events/pay-c/availability"

# UUID — метки по порядку первого появления (порядок файлов фиксирован .order).
python3 - "$out" <<'PY'
import os, re, sys
out = sys.argv[1]
labels = {}
rx = re.compile(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}')
def label(m):
    key = m.group(0).lower()
    return labels.setdefault(key, '<uuid-%d>' % (len(labels) + 1)) + ('' if m.group(0) == key else '^')
for name in open(os.path.join(out, '.order')).read().split():
    for ext in ('head', 'body', 'txt'):
        path = os.path.join(out, name + '.' + ext)
        if os.path.exists(path):
            text = open(path, encoding='utf-8').read()
            open(path, 'w', encoding='utf-8').write(rx.sub(label, text))
os.remove(os.path.join(out, '.order'))
PY
