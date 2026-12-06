#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
action=${1:-}
if [[ $action = stage ]]; then
    [[ $# = 3 && -f $2 && -f $3 ]]
    ROUTE_STATE=$(mktemp -d /tmp/eh-route22-XXXXXXXX)
    trap 's=$?; if ((s)); then rm -rf -- "$ROUTE_STATE"; fi' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    trap 'exit 129' HUP
    install -m 444 -- "$2" "$ROUTE_STATE/events"
    install -m 444 -- "$3" "$ROUTE_STATE/repeat-events"
    python3 - "$ROUTE_STATE/events" "$ROUTE_STATE/repeat-events" <<'PY'
import json, sys
from pathlib import Path

a, b = [json.loads(Path(path).read_bytes()) for path in sys.argv[1:]]
versions = []
for rows in (a, b):
    numbers = {row.pop("assignmentVersion") for row in rows}
    if len(numbers) != 1 or type(version := numbers.pop()) is not int or version <= 0:
        sys.exit("Нет общей положительной версии снимка.")
    versions.append(version)
if versions[0] >= versions[1] or a != b:
    sys.exit("Для повтора нужны одинаковые данные с возрастающими версиями.")
PY
    mkdir "$ROUTE_STATE"/{credentials,browser}
    openssl rand -hex 32 > "$ROUTE_STATE/secret"
    openssl rand -hex 12 > "$ROUTE_STATE/run"
    # Оператор может выбрать другой диапазон для параллельных учебных проектов.
    base=${ROUTE_PORT_BASE:-24310}
    [[ $base =~ ^[1-5][0-9]{4}$ ]]
    printf '%s\n' "$base" > "$ROUTE_STATE/port"
    (cd "$ROUTE_STATE" && sha256sum events repeat-events > digest)
else
    ROUTE_STATE=${2:?Нужен каталог stage}
fi
export ROUTE_STATE
export ROUTE_EXPORT=events
if [[ $action = repeat ]]; then ROUTE_EXPORT=repeat-events; fi
[[ $ROUTE_STATE =~ ^/tmp/eh-route22-[[:alnum:]]{8}$ && -O $ROUTE_STATE && ! -L $ROUTE_STATE ]]
project=${ROUTE_STATE##*/}
project=${project,,}
export COMPOSE_PROJECT_NAME=$project
exec 9<"$ROUTE_STATE"
flock -n 9 || { echo 'С этим стендом уже работает другой процесс.' >&2; exit 1; }
c=(docker compose --env-file /dev/null -p "$project" -f compose.yaml -f compose.bitrix-catalog.yaml
    -f infra/login/compose.yaml -f infra/login/localhost.compose.yaml -f infra/login/dev-payments.compose.yaml
    -f infra/login/tests/snapshot-route.yaml)
record() { printf '%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$action" "$*" >> "$ROUTE_STATE/protocol.tsv"; }
step=preflight
mark() { step=$1; record "начат: $step"; }
daemon_id() { timeout 10 docker info --format '{{.ID}}'; }
cleanup() {
    local daemon id kind remaining
    daemon=$(daemon_id) || return 1
    [[ -n $daemon && $(<"$ROUTE_STATE/started") = "$daemon:$project:$PWD" ]] || return 1
    # Удаляем по меткам, а не по compose-файлу: конфигурация могла стать недоступна.
    for kind in container network volume; do
        local query=(docker "$kind" ls -q)
        [[ $kind != container ]] || query+=(-a)
        query+=(--filter "label=com.docker.compose.project=$project")
        remaining=$(timeout 15 "${query[@]}") || return 1
        for id in $remaining; do
            case $kind in
                container) timeout 30 docker container rm -fv "$id" >/dev/null || return 1 ;;
                network|volume) timeout 25 docker "$kind" rm "$id" >/dev/null || return 1 ;;
            esac
        done
        remaining=$(timeout 15 "${query[@]}") || return 1
        [[ -z $remaining ]] || return 1
    done
    local tags tag
    tags=$(timeout 15 docker image ls --format '{{.Repository}}:{{.Tag}}') || return 1
    for tag in "$project-php:latest" "$project-web:latest" "$project-gateway:latest" "$project-route-browser:latest"; do
        if grep -Fqx "$tag" <<<"$tags"; then timeout 30 docker image rm "$tag" >/dev/null || return 1; fi
    done
    rm -rf -- "$ROUTE_STATE/credentials" "$ROUTE_STATE/secret"
    mv -- "$ROUTE_STATE/started" "$ROUTE_STATE/cleaned"
}
finish() {
    local rc=$?
    trap - EXIT
    trap '' HUP INT TERM
    record "код=$rc этап=$step"
    if [[ $action != create || $rc != 0 ]]; then
        if cleanup; then record 'очистка выполнена'; else record 'очистка не завершена'; rc=1; fi
    fi
    exit "$rc"
}
arm() {
    trap finish EXIT
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
}
if [[ $action = cleanup || $action = repeat ]]; then
    [[ -f $ROUTE_STATE/started && ! -L $ROUTE_STATE/started ]]
    if [[ $action = repeat ]]; then [[ ${ROUTE_SLOT:-} = 1 ]]; fi
    arm
    if [[ $action = cleanup ]]; then exit 0; fi
fi
(cd "$ROUTE_STATE" && sha256sum -c digest >&2)
selection=$(node -e '
const e=JSON.parse(require("fs").readFileSync(process.argv[1]));
const get=k=>e.find(x=>x.id===k);
const free=e.filter(x=>/^dev-open-meeting(?:-\d+)?$/.test(x.id)).sort((a,b)=>
   Number(b.id.split("-")[3]||1)-Number(a.id.split("-")[3]||1))[0];
const paid=free && get(free.id.replace("dev-open-","dev-paid-"));
if(!free?.published || Number(free.price)!==0 || !paid?.published || !(Number(paid.price)>0) ||
   !get("city-archive") || get("city-archive").organizerId!==null ||
   !/^[1-9]\d*$/.test(get("print-studio")?.organizerId)) process.exit(1);
console.log(get("print-studio").organizerId,free.id,paid.id)' "$ROUTE_STATE/events")
read -r owner DEV_FREE_ID DEV_PAID_ID <<<"$selection"
export DEV_FREE_ID DEV_PAID_ID
base=$(<"$ROUTE_STATE/port")
export WEB_PORT=$base API_PORT=$((base+1)) LOGIN_GATEWAY_PORT=$((base+2)) LOGIN_MAILPIT_PORT=$((base+3))
export ACCOUNT_WEB_ORIGIN=http://localhost:$WEB_PORT ACCOUNT_API_ORIGIN=http://localhost:$API_PORT
export DEV_GATEWAY_ORIGIN=http://localhost:$LOGIN_GATEWAY_PORT EVENTHUB_DEV_ALIASES=1
export GATEWAY_SECRET="$(<"$ROUTE_STATE/secret")" GATEWAY_URL=http://gateway:8080
services=(db init export api web gateway smtp mailpit account-mail confirmations participant-exports payment-notifications payment-reconciliation payment-refunds)
up() { timeout 240 "${c[@]}" up -d --no-build "${services[@]}"; }
ready() {
    timeout 120 bash -c 'until curl -fsS --noproxy "*" --max-time 4 "$1/api/v1/events" >/dev/null &&
      curl -fsS --noproxy "*" --max-time 5 "$2/login" >/dev/null; do sleep 2; done' _ "$ACCOUNT_API_ORIGIN" "$ACCOUNT_WEB_ORIGIN"
}
browser() {
    timeout 300 "${c[@]}" run --rm -T --no-deps -e DEV_FREE_ID -e DEV_PAID_ID --user "$(id -u):$(id -g)" route-browser "$1" "$(<"$ROUTE_STATE/run")"
}
import_and_check_roles() {
    timeout 40 "${c[@]}" run --rm -T --no-deps sync sh bin/sync.sh once
    browser roles
    timeout 30 "${c[@]}" up -d --no-build sync
}
snapshot() {
    timeout 20 "${c[@]}" exec -T db psql -XAt -U eventhub -v ON_ERROR_STOP=1 <<'SQL'
SELECT id,published,md5(content::text) FROM events ORDER BY id;
SELECT id FROM accounts ORDER BY id;
SELECT account_id,role FROM staff_roles ORDER BY 1,2;
SELECT event_id,account_id FROM organizer_assignments ORDER BY 1;
SELECT group_id,id,cancelled_at FROM registrations ORDER BY id;
SELECT gateway_payment_id,captured_at FROM paid_payment_attempts ORDER BY hold_id;
SQL
}
case "$action" in
    stage)
        timeout 15 "${c[@]}" --profile '*' config --format json | node -e '
const config=JSON.parse(require("fs").readFileSync(0)), assert=require("node:assert/strict");
for(const resource of [...Object.values(config.networks),...Object.values(config.volumes)]) {
    assert.ok(!resource.external && resource.name.startsWith(config.name+"_"));
}
assert.equal(config.services.sync.environment.BITRIX_EXPORT_URL,"http://export/events");
assert.equal(config.services.export.volumes[0].read_only,true);
for(const k of ["web","api","gateway","mailpit"]) for(const port of config.services[k].ports)
    assert.equal(port.host_ip,"127.0.0.1");
assert.equal(config.services.gateway.environment.GATEWAY_WEBHOOK_URL,"http://api:8080/webhooks/gateway");'
        printf '%s\n' "$ROUTE_STATE"
        ;;
    create)
        [[ ${ROUTE_SLOT:-} = 1 && ! -e $ROUTE_STATE/started && ! -e $ROUTE_STATE/cleaned ]]
        for kind in 'ps -aq' 'volume ls -q' 'network ls -q'; do
            found=$(timeout 10 docker $kind --filter "label=com.docker.compose.project=$project")
            [[ -z $found ]]
        done
        for port in "$WEB_PORT" "$API_PORT" "$LOGIN_GATEWAY_PORT" "$LOGIN_MAILPIT_PORT"; do
            found=$(ss -H -ltn "sport = :$port"); [[ -z $found ]]
        done
        tags=$(timeout 15 docker image ls --format '{{.Repository}}:{{.Tag}}')
        for tag in php web gateway route-browser; do
            if grep -Fxq "$project-$tag:latest" <<<"$tags"; then exit 1; fi
        done
        daemon=$(daemon_id)
        [[ -n $daemon ]]
        printf '%s\n' "$daemon:$project:$PWD" > "$ROUTE_STATE/started"
        arm
        record "проект=$project ревизия=$(git rev-parse HEAD) product-test=$(git -C product-test rev-parse HEAD)"
        git diff HEAD -- apps infra | sha256sum >> "$ROUTE_STATE/protocol.tsv"
        sha256sum infra/login/tests/{snapshot-route.sh,snapshot-route.yaml,handoff-browser.cjs} >> "$ROUTE_STATE/protocol.tsv"
        mark build
        timeout 1200 "${c[@]}" build api web gateway route-browser
        mark up
        up
        ready
        mark accounts
        ids=$(timeout 450 "${c[@]}" run --rm -T --no-deps --user "$(id -u):$(id -g)" -e REVIEW_EXISTING=0 prepare)
        read -r org admin <<<"$ids"
        [[ $org = "$owner" && $admin =~ ^[1-9][0-9]*$ && $org != "$admin" ]] || { echo 'Назначение снимка не соответствует тестовому организатору.' >&2; exit 1; }
        for role in organizer admin; do
            id=$org; [[ $role != admin ]] || id=$admin
            timeout 15 "${c[@]}" exec -T api php bin/staff-role.php grant "$id" "$role"
        done
        mark import-and-roles
        import_and_check_roles
        timeout 120 "${c[@]}" run --rm -T --no-deps --user "$(id -u):$(id -g)" -e REVIEW_EXISTING=1 -e EVENTHUB_DEV_REGISTRATION=1 -e DEV_FREE_ID -e DEV_PAID_ID prepare
        mark browser-create
        browser create
        mark snapshot-before
        snapshot > "$ROUTE_STATE/before"
        sha256sum "$ROUTE_STATE/before" "$ROUTE_STATE/browser/result.json" >> "$ROUTE_STATE/protocol.tsv"
        ;;
    repeat)
        [[ ${ROUTE_SLOT:-} = 1 && -s $ROUTE_STATE/before ]]
        [[ $(<"$ROUTE_STATE/started") = "$(daemon_id):$project:$PWD" ]]
        mark restart-with-volumes
        timeout 90 "${c[@]}" --profile '*' down
        up
        ready
        mark import-and-roles
        import_and_check_roles
        mark snapshot-compare
        snapshot > "$ROUTE_STATE/after"
        cmp "$ROUTE_STATE/before" "$ROUTE_STATE/after"
        sha256sum "$ROUTE_STATE/after" >> "$ROUTE_STATE/protocol.tsv"
        mark browser-verify
        browser verify
        ;;
    *) exit 2 ;;
esac
