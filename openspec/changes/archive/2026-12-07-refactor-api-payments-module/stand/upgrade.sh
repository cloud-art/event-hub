#!/bin/sh
# upgrade.sh <старый образ API> <новый образ API>: задача 5.2 refactor-api-payments-module.
# Стенд эталона (../baseline/compose.yaml) поднимается на старом образе; создаются незавершённые операции:
#   R — возврат при таймауте шлюза (шлюз зафиксировал возврат и не ответил, повтор отложен);
#   P — платёж при таймауте создания (шлюз создал и не ответил), сверка остановлена; платёж оплачен у шлюза,
#       уведомление принято старым API, обработчик уведомлений остановлен (уведомление не обработано);
#   H — бронь, ожидающая оплаты (оплачивается у шлюза уже после обновления).
# Затем API и все обработчики пересоздаются на новом образе (docker compose up -d), операции должны завершиться
# новыми процессами без второго платежа или возврата у двойника. Проект ehpay-up-<суффикс> удаляется.
set -eu
cd "$(dirname "$0")/../baseline"
old=$1 new=$2
export BASELINE_API_IMAGE="$old" BASELINE_DOUBLES_IMAGE="${BASELINE_DOUBLES_IMAGE:-ehpay-q7m3-doubles:local}"
export PROJECT="ehpay-up-$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')"
export EXPORT_FILE="${TMPDIR:-/tmp}/$PROJECT-events.json"
python3 export.py "$EXPORT_FILE"
dc() { docker compose -p "$PROJECT" -f compose.yaml "$@"; }
trap 'dc down -v >/dev/null 2>&1; rm -f "$EXPORT_FILE"' EXIT
dc up -d --wait >/dev/null 2>&1
sql() { dc exec -T db psql -XAt -U eventhub_test -d eventhub_test -c "$1"; }
base="http://$(dc port api 8080)" gw="http://$(dc port gateway 8080)" mail="http://$(dc port mailpit 8025)"
secret=baseline-gateway-secret
say() { printf '%s %s\n' "$(date +%T)" "$*"; }
chaos() { curl -sS -o /dev/null -X PUT -H 'Content-Type: application/json' -d "$1" "$gw/_admin/chaos"; say "chaos $1"; }
calm='{"error_rate":0,"timeout_rate":0,"timeout_commit_rate":0,"webhook_duplicate_rate":0,"webhook_late_rate":0}'
wait_sql() {
    deadline=$(( $(date +%s) + $2 ))
    until [ "$(sql "$1")" = t ]; do
        [ "$(date +%s)" -lt "$deadline" ] || { say "НЕ ДОЖДАЛИСЬ: $1"; exit 1; }
        sleep 1
    done
    say "ok: $1"
}
account() {
    creds="{\"email\":\"$1\",\"password\":\"тестовый пароль\"}"
    curl -sS -o /dev/null -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/accounts"
    token=$(sql "SELECT pending_token FROM accounts WHERE email='$1'")
    curl -sS -o /dev/null -H 'Content-Type: application/json' -d "{\"token\":\"$token\"}" "$base/api/v1/accounts/confirm-email"
    curl -sS -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/token" \
        | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])'
}
co() { # co <токен> <мероприятие> <ключ> <тело> → код ответа
    curl -sS -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $1" -H "Idempotency-Key: $3" \
        -H 'Content-Type: application/json' -d "$4" "$base/api/v1/events/$2/paid-checkout"
}
hold() { sql "SELECT h.hold_id FROM paid_hold_requests h JOIN accounts a ON a.id::text=h.booker_id WHERE a.email='$1' AND h.command_key='$2'"; }
gwpay() { # платёж двойника по order_id (брони)
    curl -sS "$gw/_admin/state" | python3 -c '
import json,sys
ps=[p["id"] for p in json.load(sys.stdin)["payments"].values() if p["metadata"].get("order_id")==sys.argv[1]]
assert len(ps)==1, ps
print(ps[0])' "$1"
}
succeed() { curl -sS -o /dev/null -X POST -u "eventhub-shop:$secret" "$gw/v1/test/payments/$1/succeed"; }
gateway() {
    curl -sS "$gw/_admin/state" | python3 -c '
import json, sys
s = json.load(sys.stdin)
orders = {}
for p in s["payments"].values():
    orders.setdefault(p["metadata"].get("order_id"), []).append(p["status"])
print("payments_total", len(s["payments"]), "refunds_total", len(s["refunds"]),
      "payments_per_order", sorted(len(v) for v in orders.values()))
for r in s["refunds"].values():
    print("refund amount", r["amount"], "status", r["status"])'
}
state() {
    say "$1"
    sql "SELECT 'groups='||count(*) FROM registration_groups UNION ALL
         SELECT 'attempts_with_id='||count(*) FILTER (WHERE gateway_payment_id IS NOT NULL)||'/'||count(*) FROM paid_payment_attempts UNION ALL
         SELECT 'notifications_unprocessed='||count(*) FILTER (WHERE outcome IS NULL)||'/'||count(*) FROM gateway_notifications UNION ALL
         SELECT 'refunds_done='||count(*) FILTER (WHERE refund_id IS NOT NULL)||'/'||count(*)||' mails='||count(*) FILTER (WHERE mail_sent_at IS NOT NULL) FROM payment_refunds UNION ALL
         SELECT 'seats='||count(*)||' held='||count(*) FILTER (WHERE expires_at IS NOT NULL) FROM seat_allocations" | tr '\n' ' '
    echo
    gateway
    dc ps --format '{{.Service}} {{.Image}}' | grep -E '^(api|notifications|reconciliation|refunds|confirmations) ' | sort | tr '\n' ';'
    echo
}

chaos "$calm"
p1=$(account payer1@example.invalid)
p2=$(account payer2@example.invalid)
p3=$(account payer3@example.invalid)
features='{"version":1,"features":[{"name":"paid-registration-public","enabled":true,"strategies":[{"name":"default","parameters":{}}]}]}'
sql "INSERT INTO registration_flag_snapshot VALUES(true,'$features') ON CONFLICT(singleton) DO UPDATE SET config=excluded.config" >/dev/null

# R: оплаченная группа из двух, отмена участия коллеги при таймауте возврата (шлюз фиксирует, не отвечает).
say "R checkout $(co "$p3" pay-c kr '{"participants":[{"name":"Третий","email":"payer3@example.invalid","mode":"hall"},{"name":"Коллега","email":"colleague@example.invalid","mode":"hall"}]}')"
hr=$(hold payer3@example.invalid kr)
succeed "$(gwpay "$hr")"
wait_sql "SELECT count(*)=1 FROM registration_groups" 60
chaos '{"timeout_rate":1,"timeout_commit_rate":1}'
mate=$(sql "SELECT id FROM registrations WHERE email='colleague@example.invalid'")
say "R cancel $(curl -sS -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $p3" "$base/api/v1/me/events/pay-c/registrations/$mate")"
wait_sql "SELECT count(*)=1 FROM payment_refunds WHERE refund_id IS NULL AND available_at > now()" 40
# P: таймаут создания платежа при остановленной сверке; оплата у шлюза при остановленном обработчике уведомлений.
dc stop -t 3 reconciliation notifications >/dev/null 2>&1
say "P checkout $(co "$p1" pay-a kp '{"participants":[{"name":"Первый","email":"payer1@example.invalid","mode":"hall"}]}')"
chaos "$calm"
hp=$(hold payer1@example.invalid kp)
succeed "$(gwpay "$hp")"
wait_sql "SELECT count(*)=1 FROM gateway_notifications WHERE outcome IS NULL" 30
# H: бронь, ожидающая оплаты.
say "H checkout $(co "$p2" pay-b kh '{"participants":[{"name":"Второй","email":"payer2@example.invalid","mode":"hall"}]}')"
hh=$(hold payer2@example.invalid kh)
state "ДО ОБНОВЛЕНИЯ (старый образ, сверка и уведомления остановлены)"

export BASELINE_API_IMAGE="$new"
dc -f ../stand/upgrade.override.yaml up -d --wait --no-deps api api-nopay notifications reconciliation refunds confirmations 2>&1 | tail -3
dc logs --no-color api 2>&1 | tail -15
base="http://$(dc port api 8080)"  # порт API назначается заново при пересоздании
state "СРАЗУ ПОСЛЕ ОБНОВЛЕНИЯ"
succeed "$(gwpay "$hh")"
wait_sql "SELECT count(*)=0 FROM gateway_notifications WHERE outcome IS NULL" 120
wait_sql "SELECT count(*)=3 FROM registration_groups" 120
wait_sql "SELECT count(*)=3 FROM paid_payment_attempts WHERE gateway_payment_id IS NOT NULL" 150
wait_sql "SELECT count(*)=1 FROM payment_refunds WHERE refund_id IS NOT NULL AND mail_sent_at IS NOT NULL" 200
wait_sql "SELECT count(*)=0 FROM registration_confirmations WHERE sent_at IS NULL" 120
sleep 5
state "ИТОГ"
sql "SELECT outcome, count(*) FROM gateway_notifications GROUP BY 1 ORDER BY 1" | sed 's/^/notifications /'
curl -sS "$mail/api/v1/messages?limit=200" | python3 -c '
import json, sys, collections
c = collections.Counter("%s | %s" % (",".join(t["Address"] for t in x["To"]), x["Subject"]) for x in json.load(sys.stdin)["messages"])
for k, v in sorted(c.items()): print("mail", v, k)'
for e in pay-a pay-b pay-c; do printf 'availability %s ' $e; curl -sS "$base/api/v1/events/$e/availability"; echo; done
curl -sS "$gw/_admin/state" | python3 -c '
import json, sys
s = json.load(sys.stdin)
assert len(s["refunds"]) == 1, s["refunds"]
orders = {}
for p in s["payments"].values(): orders.setdefault(p["metadata"].get("order_id"), []).append(p)
assert len(orders) == 3 and all(len(v) == 1 for v in orders.values()), orders
print("ПРОВЕРКА: 3 брони — 3 платежа у двойника (по одному), 1 возврат")'
