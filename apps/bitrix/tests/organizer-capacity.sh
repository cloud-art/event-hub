#!/bin/sh
set -eu
# Только одноразовый проект с установленной CMS и доступным /audit:ro.
: "${BX:?Укажите путь к обёртке compose одноразовой CMS}"
test "${ORGANIZER_TEST:-}" = isolated
: "${BITRIX_PROJECT:?Укажите точное имя одноразового Compose-проекта}"
case "$BITRIX_PROJECT" in eventhub-sync-test-?*) ;; *) echo 'Это не тестовый проект.' >&2; exit 2;; esac
sh "$BX" config --format json | python3 -c '
import json, sys
c = json.load(sys.stdin)
p = sys.argv[1]
if c["name"] != p:
    sys.exit("Обёртка указывает на другой проект.")
for service, volume, target in [("cms", "www", "/www"), ("db", "db", "/var/lib/mysql")]:
    s = c["services"][service]
    mounts = [v for v in s["volumes"] if v["target"] == target]
    v = c["volumes"][volume]
    if (s.get("ports") or len(mounts) != 1 or mounts[0]["type"] != "volume"
        or mounts[0]["source"] != volume or v["name"] != p + "_" + volume
        or v.get("external") or v.get("driver_opts")):
        sys.exit("Требуются собственные тома проекта и отсутствие опубликованных портов.")
' "$BITRIX_PROJECT"
for volume in www db; do
    labels=$(timeout 5 docker volume inspect --format \
        '{{index .Labels "com.docker.compose.project"}}/{{index .Labels "com.docker.compose.volume"}}' \
        "${BITRIX_PROJECT}_$volume")
    test "$labels" = "$BITRIX_PROJECT/$volume" || { echo 'Не подтверждён владелец тома.' >&2; exit 2; }
done
nonce=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
export FORM_HOST="form-$nonce" FORM_LOGIN="capacity-$nonce"
FORM_PASSWORD="Aa1!$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
export FORM_PASSWORD
tests=$(cd "$(dirname "$0")" && pwd)
# Отдельный HTTP-процесс видит те же данные CMS; подстановка связи локальна для него.
container=$(sh "$BX" run -d --rm --no-deps --pull never --name "$FORM_HOST" \
    -v "$tests/../../api/src/Content:/audit-api:ro" \
    -e ORGANIZER_TEST -e FORM_LOGIN -e FORM_PASSWORD -e EVENTHUB_STATUS_API=file:///tmp/organizer-status \
    -e BITRIX_STATUS_TOKEN=isolated cms sh -ec \
    'php83 -d short_open_tag=On /audit/organizer-capacity-fixture.php && exec sh /opt/serve.sh')
trap 'timeout 15 docker stop -t 2 "$container" >/dev/null 2>&1 || :' EXIT
for attempt in $(seq 1 30); do
    if timeout 4 docker exec "$container" wget -q -O /dev/null http://127.0.0.1:8080/favicon.ico; then break; fi
    if [ "$attempt" = 30 ]; then echo 'Тестовая форма не запустилась.' >&2; exit 1; fi
    sleep 1
done
sh "$BX" run --rm --no-deps --pull never -T -v "$tests:/audit:ro" \
    -e ORGANIZER_TEST -e FORM_LOGIN -e FORM_PASSWORD -e FORM_HOST \
    --entrypoint node wizard /audit/organizer-capacity.cjs
