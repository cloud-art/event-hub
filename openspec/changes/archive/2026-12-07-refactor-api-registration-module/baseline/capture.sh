#!/bin/sh
# Снимает ответы маршрутов модуля Registration: capture.sh <новый-каталог-результата>.
# Нужен поднятый compose.yaml этого каталога (переменные PROJECT, BASELINE_API_IMAGE, EXPORT_FILE).
# Случайные значения (nonce, Retry-After, токены) заменяются метками, UUID — метками <uuid-N> по порядку
# первого появления в ответах (повтор с тем же ключом обязан вернуть ту же метку), чтобы ответы сравнивались побайтно.
# Ограничение частоты — 5 попыток в минуту на аккаунт, поэтому разделы используют разные аккаунты.
set -eu
cd "$(dirname "$0")"
out=$1
mkdir "$out"
dc() { docker compose -p "$PROJECT" -f compose.yaml "$@"; }
sql() { dc exec -T db psql -XAt -U eventhub_test -d eventhub_test -c "$1"; }
base="http://$(dc port api 8080)"
nopay="http://$(dc port api-nopay 8080)"
web=https://web.example.invalid
mask() {
    sed -E -e 's/[0-9a-f]{64}/<hex64>/g' \
        -e 's/^(retry-after): [0-9]+$/\1: <n>/I' -e "s/nonce-[A-Za-z0-9+\/=]+/nonce-<n>/g" -e 's/nonce="[A-Za-z0-9+\/=]+"/nonce="<n>"/g'
}
# Код и заголовки без Date/Host/X-Powered-By — <имя>.head, тело — <имя>.body.
snap() {
    name=$1; shift
    echo "$name" >> "$out/.order"
    curl -sS -D "$out/$name.head" -o "$out/$name.body" "$@"
    tr -d '\r' < "$out/$name.head" | grep -Eiv '^(date|host|x-powered-by):' | mask > "$out/.tmp"
    mv "$out/.tmp" "$out/$name.head"
    mask < "$out/$name.body" > "$out/.tmp"
    mv "$out/.tmp" "$out/$name.body"
}
account() {
    creds="{\"email\":\"$1\",\"password\":\"тестовый пароль\"}"
    curl -sS -o /dev/null -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/accounts"
    token=$(sql "SELECT pending_token FROM accounts WHERE email='$1'")
    curl -sS -o /dev/null -H 'Content-Type: application/json' -d "{\"token\":\"$token\"}" "$base/api/v1/accounts/confirm-email"
    curl -sS -H 'Content-Type: application/json' -d "$creds" "$base/api/v1/sessions/token" \
        | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])'
}
cookie() {
    curl -sS -D - -o /dev/null -H "Origin: $web" -H 'Content-Type: application/json' \
        -d "{\"email\":\"$1\",\"password\":\"тестовый пароль\"}" "$base/api/v1/sessions/browser" \
        | tr -d '\r' | sed -n -E 's/^set-cookie: __Host-eventhub=([0-9a-f]{64}).*/\1/Ip'
}
flags() {
    features=$(python3 -c 'import json,sys; print(json.dumps({"version":1,"features":[{"name":n,"enabled":True,"strategies":[{"name":"default","parameters":{}}]} for n in sys.argv[1:]]}))' "$@")
    sql "INSERT INTO registration_flag_snapshot VALUES(true,'$features') ON CONFLICT(singleton) DO UPDATE SET config=excluded.config" >/dev/null
}
counts() {
    sql "SELECT 'groups', count(*) FROM registration_groups UNION ALL SELECT 'registrations', count(*) FROM registrations
        UNION ALL SELECT 'cancelled', count(*) FROM registrations WHERE cancelled_at IS NOT NULL
        UNION ALL SELECT 'seats', count(*) FROM seat_allocations UNION ALL SELECT 'refusals', count(*) FROM registration_refusals
        UNION ALL SELECT 'holds', count(*) FROM paid_hold_requests UNION ALL SELECT 'attempts', count(*) FROM paid_payment_attempts
        UNION ALL SELECT 'notices', count(*) FROM registration_confirmations" > "$out/$1.txt"
}
reg() { # reg <имя> <токен> <событие> <ключ> <тело> [curl...]
    name=$1 tok=$2 event=$3 key=$4 body=$5; shift 5
    snap "$name" -H "Authorization: Bearer $tok" -H "Idempotency-Key: $key" -H 'Content-Type: application/json' -d "$body" "$@" \
        "$base/api/v1/events/$event/registrations"
}
one() { printf '{"participants":[{"name":"%s","email":"%s","mode":"%s"}]}' "$1" "$2" "$3"; }
availability() { for id in reg-free reg-online reg-soon reg-paid reg-closed reg-admin reg-admin-soon; do snap "$1-$id" "$base/api/v1/events/$id/availability"; done; }

owner=$(account owner@example.invalid)
colleague=$(account colleague@example.invalid)
stranger=$(account stranger@example.invalid)
staff=$(account worker@staff.example.invalid)
availability availability-start
counts counts-start

# 1. Допуск: без снимка флагов, только сотрудники, затем открыто всем.
snap access-guest "$base/api/v1/events/reg-free/registration-access"
snap access-options -X OPTIONS -H "Origin: $web" "$base/api/v1/events/reg-free/registration-access"
snap access-options-foreign -X OPTIONS -H 'Origin: https://other.example.invalid' "$base/api/v1/events/reg-free/registration-access"
snap access-noflags -H "Authorization: Bearer $owner" "$base/api/v1/events/reg-free/registration-access"
flags free-registration-staff paid-registration-staff
snap access-staffonly-staff -H "Authorization: Bearer $staff" "$base/api/v1/events/reg-free/registration-access"
snap access-staffonly-staff-paid -H "Authorization: Bearer $staff" "$base/api/v1/events/reg-paid/registration-access"
snap access-staffonly-owner -H "Authorization: Bearer $owner" "$base/api/v1/events/reg-free/registration-access"
counts counts-staffonly-before
reg reg-staffonly-owner "$owner" reg-free staff-1 "$(one Заказчик owner@example.invalid online)"
counts counts-staffonly-after-owner
reg reg-staffonly-staff "$staff" reg-online staff-1 "$(one Сотрудник worker@staff.example.invalid online)"
counts counts-staffonly-after-staff
flags free-registration-public paid-registration-public
for id in reg-free reg-online reg-soon reg-paid reg-closed reg-admin missing-event; do
    snap "access-$id" -H "Authorization: Bearer $owner" "$base/api/v1/events/$id/registration-access"
done
cookie=$(cookie owner@example.invalid)
snap access-cookie -H "Origin: $web" -b "__Host-eventhub=$cookie" "$base/api/v1/events/reg-free/registration-access"
snap access-cookie-noorigin -b "__Host-eventhub=$cookie" "$base/api/v1/events/reg-free/registration-access"

# 2. Бесплатная запись (не больше 5 попыток на аккаунт в минуту).
group='{"participants":[{"name":"Заказчик","email":"owner@example.invalid","mode":"hall"},{"name":"Коллега","email":"colleague@example.invalid","mode":"online"}]}'
reg reg-200 "$owner" reg-free k1 "$group"
reg reg-repeat-200 "$owner" reg-free k1 "$group"
reg reg-key-conflict-409 "$owner" reg-free k1 "$(one Другой other@example.invalid online)"
reg reg-duplicate-409 "$owner" reg-free k2 "$(one Заказчик owner@example.invalid online)"
reg reg-insufficient-409 "$owner" reg-free k3 '{"participants":[{"name":"A","email":"a@example.invalid","mode":"hall"},{"name":"B","email":"b@example.invalid","mode":"hall"}]}'
b=$(account b@example.invalid)
reg reg-insufficient-repeat-409 "$b" reg-free k3 '{"participants":[{"name":"A","email":"a2@example.invalid","mode":"hall"},{"name":"B","email":"b2@example.invalid","mode":"hall"}]}'
reg reg-insufficient-replay-409 "$b" reg-free k3 '{"participants":[{"name":"A","email":"a2@example.invalid","mode":"hall"},{"name":"B","email":"b2@example.invalid","mode":"hall"}]}'
reg reg-422-email "$b" reg-free k4 "$(one Имя not-an-email online)"
reg reg-422-mode "$b" reg-free k5 "$(one Имя c@example.invalid stage)"
reg reg-422-extra "$b" reg-free k6 '{"participants":[{"name":"Имя","email":"c@example.invalid","mode":"online","x":1}]}'
c=$(account c@example.invalid)
reg reg-422-shape "$c" reg-free k7 '{"people":[]}'
reg reg-422-empty "$c" reg-free k8 '{"participants":[]}'
reg reg-422-eleven "$c" reg-free k9 "$(python3 -c 'import json; print(json.dumps({"participants":[{"name":"P%d"%i,"email":"p%d@example.invalid"%i,"mode":"online"} for i in range(11)]}))')"
reg reg-400-json "$c" reg-free k10 '{bad'
reg reg-415 "$c" reg-free k11 "$(one Имя c@example.invalid online)" -H 'Content-Type: text/plain'
d=$(account d@example.invalid)
snap reg-400-key -H "Authorization: Bearer $d" -H 'Content-Type: application/json' -d "$(one Имя d@example.invalid online)" "$base/api/v1/events/reg-free/registrations"
reg reg-404 "$d" missing-event k1 "$(one Имя d@example.invalid online)"
reg reg-closed-409 "$d" reg-closed k1 "$(one Имя d@example.invalid hall)"
reg reg-mode-409 "$d" reg-online k2 "$(one Имя d@example.invalid hall)"
reg reg-online-200 "$d" reg-online k3 "$(one Зритель viewer@example.invalid online)"
snap reg-guest -H 'Idempotency-Key: g' -H 'Content-Type: application/json' -d "$(one Имя g@example.invalid online)" "$base/api/v1/events/reg-free/registrations"
snap reg-options -X OPTIONS -H "Origin: $web" "$base/api/v1/events/reg-free/registrations"
snap reg-cookie-noorigin -b "__Host-eventhub=$cookie" -H 'Idempotency-Key: n' -H 'Content-Type: application/json' -d "$(one Имя n@example.invalid online)" "$base/api/v1/events/reg-free/registrations"
counts counts-after-free
availability availability-after-free

# 3. Ограничение частоты: шестая попытка за минуту — 429 с Retry-After.
r=$(account rate@example.invalid)
for i in 1 2 3 4 5; do reg "rate-$i" "$r" reg-free "rate-$i" '{"participants":[]}'; done
reg rate-429 "$r" reg-free rate-6 "$(one Имя rate@example.invalid online)"
sql "SELECT count(*) FROM registration_attempts a JOIN accounts c ON c.id=a.account_id WHERE c.email='rate@example.invalid'" > "$out/rate-attempts.txt"

# 4. Платная ветка: шлюз не настроен (503), шлюз недоступен (бронь и попытка оплаты), ошибки до брони.
p=$(account payer@example.invalid)
paid() { name=$1 url=$2 key=$3 body=$4; shift 4
    snap "$name" -H "Authorization: Bearer $p" -H "Idempotency-Key: $key" -H 'Content-Type: application/json' -d "$body" "$@" "$url/api/v1/events/reg-paid/paid-checkout"; }
paid paid-503 "$nopay" pk1 "$(one Плательщик payer@example.invalid hall)"
paid paid-unreachable "$base" pk2 "$(one Плательщик payer@example.invalid hall)"
paid paid-unreachable-repeat "$base" pk2 "$(one Плательщик payer@example.invalid hall)"
paid paid-unreachable-checkout "$base" pk3 "$(one Второй second@example.invalid hall)" -H 'Accept: application/vnd.eventhub.checkout+json'
paid paid-422 "$base" pk4 "$(one Плательщик bad hall)"
p2=$(account payer2@example.invalid)
p=$p2
paid paid-key-400 "$base" '' "$(one Плательщик payer2@example.invalid hall)"
paid paid-other-payer "$base" pk5 "$(one Плательщик payer2@example.invalid hall)"
snap paid-missing-event-404 -H "Authorization: Bearer $p2" -H 'Idempotency-Key: pk6' -H 'Content-Type: application/json' -d "$(one П payer2@example.invalid hall)" "$base/api/v1/events/missing-event/paid-checkout"
snap paid-options -X OPTIONS -H "Origin: $web" "$base/api/v1/events/reg-paid/paid-checkout"
snap paid-guest -H 'Idempotency-Key: g' -H 'Content-Type: application/json' -d "$(one Имя g@example.invalid hall)" "$base/api/v1/events/reg-paid/paid-checkout"
counts counts-after-paid

# 5. Отмена участником и заказчиком: 204, повтор 204, 404, 409 cancellation_closed, OPTIONS, гость.
regid() { sql "SELECT r.id FROM registrations r JOIN registration_groups g ON g.id=r.group_id WHERE g.event_id='$1' AND r.email='$2' AND r.cancelled_at IS NULL"; }
cancel() { name=$1 tok=$2 event=$3 id=$4; shift 4
    snap "$name" -X DELETE -H "Authorization: Bearer $tok" "$@" "$base/api/v1/me/events/$event/registrations/$id"; }
own=$(regid reg-free owner@example.invalid)
mate=$(regid reg-free colleague@example.invalid)
cancel cancel-stranger-404 "$stranger" reg-free "$own"
cancel cancel-unknown-404 "$owner" reg-free 00000000-0000-0000-0000-000000000000
cancel cancel-wrong-event-404 "$owner" reg-online "$own"
snap cancel-guest -X DELETE "$base/api/v1/me/events/reg-free/registrations/$own"
snap cancel-options -X OPTIONS -H "Origin: $web" "$base/api/v1/me/events/reg-free/registrations/$own"
cancel cancel-booker-204 "$owner" reg-free "$own"
cancel cancel-booker-repeat-204 "$owner" reg-free "$own"
cancel cancel-participant-204 "$colleague" reg-free "$mate"
cancel cancel-participant-repeat-204 "$colleague" reg-free "$mate"
s=$(account soon@example.invalid)
reg reg-soon-200 "$s" reg-soon s1 "$(one Скоро soon@example.invalid hall)"
cancel cancel-soon-409 "$s" reg-soon "$(regid reg-soon soon@example.invalid)"
cancel cancel-soon-repeat-409 "$s" reg-soon "$(regid reg-soon soon@example.invalid)"
counts counts-after-cancel
availability availability-after-cancel
sql "SELECT r.email, c.delivery_key, c.sent_at IS NULL FROM registration_confirmations c JOIN registrations r ON r.id=c.registration_id
    ORDER BY r.email, c.delivery_key" > "$out/notices-after-cancel.txt"

# 6. Административная отмена: роль admin на назначенном мероприятии, свежая проверка источника (60 с).
a=$(account admin@example.invalid)
adminid=$(sql "SELECT id FROM accounts WHERE email='admin@example.invalid'")
x=$(account x@example.invalid)
reg reg-admin-200 "$x" reg-admin a1 '{"participants":[{"name":"X","email":"x@example.invalid","mode":"hall"},{"name":"Y","email":"y@example.invalid","mode":"hall"}]}'
reg reg-admin-soon-200 "$x" reg-admin-soon a2 "$(one Z z@example.invalid hall)"
target=$(regid reg-admin y@example.invalid)
late=$(regid reg-admin-soon z@example.invalid)
admin() { name=$1 tok=$2 event=$3 id=$4; shift 4
    snap "$name" -X DELETE -H "Authorization: Bearer $tok" "$@" "$base/api/v1/organizer/events/$event/registrations/$id"; }
snap admin-guest -X DELETE "$base/api/v1/organizer/events/reg-admin/registrations/$target"
snap admin-options -X OPTIONS -H "Origin: $web" "$base/api/v1/organizer/events/reg-admin/registrations/$target"
admin admin-norole-403 "$a" reg-admin "$target"
sql "INSERT INTO staff_roles VALUES ($adminid,'organizer')" >/dev/null
sql "INSERT INTO organizer_assignments VALUES ('reg-admin',$adminid),('reg-admin-soon',$adminid) ON CONFLICT(event_id) DO UPDATE SET account_id=excluded.account_id" >/dev/null
sql "UPDATE organizer_source SET checked_at=now()" >/dev/null
admin admin-organizer-403 "$a" reg-admin "$target"
sql "INSERT INTO staff_roles VALUES ($adminid,'admin')" >/dev/null
sql "UPDATE organizer_source SET checked_at=now()-interval '61 seconds'" >/dev/null
admin admin-stale-403 "$a" reg-admin "$target"
sql "UPDATE organizer_source SET checked_at=now()+interval '10 minutes'" >/dev/null
admin admin-unassigned-403 "$a" reg-free "$mate"
admin admin-unknown-404 "$a" reg-admin 00000000-0000-0000-0000-000000000000
admin admin-soon-409 "$a" reg-admin-soon "$late"
admin admin-204 "$a" reg-admin "$target"
admin admin-repeat-204 "$a" reg-admin "$target"
sql "DELETE FROM staff_roles WHERE role='admin'" >/dev/null
admin admin-revoked-403 "$a" reg-admin "$(regid reg-admin x@example.invalid)"
counts counts-after-admin
availability availability-after-admin
sql "SELECT r.email, c.delivery_key, c.sent_at IS NULL, r.cancelled_at IS NOT NULL FROM registration_confirmations c
    JOIN registrations r ON r.id=c.registration_id JOIN registration_groups g ON g.id=r.group_id WHERE g.event_id LIKE 'reg-admin%'
    ORDER BY r.email, c.delivery_key" > "$out/notices-after-admin.txt"

# 7. Ссылка на трансляцию: страница, неверный токен, действующий токен, токен отменённой записи.
snap stream-get "$base/api/v1/registration-stream"
snap stream-post-invalid -X POST -d 'token=xyz' "$base/api/v1/registration-stream"
snap stream-post-unknown -X POST -d "token=$(printf 'a%.0s' $(seq 64))" "$base/api/v1/registration-stream"
viewer=$(regid reg-online viewer@example.invalid)
good=$(printf 'b%.0s' $(seq 64))
sql "INSERT INTO registration_stream_grants VALUES (encode(sha256(convert_to('$good','UTF8')),'hex'),'$viewer')" >/dev/null
snap stream-post-303 -X POST -d "token=$good" "$base/api/v1/registration-stream"
cancel cancel-viewer-204 "$d" reg-online "$viewer"
snap stream-post-cancelled -X POST -d "token=$good" "$base/api/v1/registration-stream"
counts counts-end

# UUID в ответах — метки по порядку первого появления.
python3 - "$out" <<'PY'
import os, re, sys
out = sys.argv[1]
labels = {}
rx = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
for name in open(os.path.join(out, '.order')).read().split():
    for ext in ('head', 'body'):
        path = os.path.join(out, name + '.' + ext)
        text = open(path, encoding='utf-8').read()
        text = rx.sub(lambda m: labels.setdefault(m.group(0), '<uuid-%d>' % (len(labels) + 1)), text)
        open(path, 'w', encoding='utf-8').write(text)
os.remove(os.path.join(out, '.order'))
PY
