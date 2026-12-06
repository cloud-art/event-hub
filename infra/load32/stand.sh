#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
action=${1:-}
if [[ $action == stage ]]; then
  export LOAD_STATE
  LOAD_STATE=$(mktemp -d /tmp/eh-load32-XXXXXXXX)
else
  export LOAD_STATE=${2:?Укажите каталог, выданный командой stage}
fi
[[ $LOAD_STATE =~ ^/tmp/eh-load32-[[:alnum:]]{8}$ && -O $LOAD_STATE && ! -L $LOAD_STATE ]]
project=${LOAD_STATE##*/}
project=${project,,}
c=(docker compose --env-file /dev/null -p "$project" -f infra/load32/compose.yaml)
if [[ $action == prepare || $action == serve || $action == run ]]; then
  expected=$(<"$LOAD_STATE/web.id")
  [[ $(timeout 10 docker image inspect -f '{{.Id}}' "${LOAD_WEB_IMAGE:?Укажите свежую сборку сайта}") == "$expected" ]]
  if [[ $action == run ]]; then
    [[ $(timeout 10 docker inspect -f '{{.Image}}' "$("${c[@]}" ps -q web)") == "$expected" ]]
  fi
fi
case "$action" in
  stage)
    printf 'Каталог стенда: %s\n' "$LOAD_STATE"
    timeout 10 docker exec eventhub-login-bx-export-1 php83 -r \
      '$s=file_get_contents("http://localhost:8090/events");if(!$s)exit(1);echo $s;' > "$LOAD_STATE/snapshot.json"
    node -e 'if(!JSON.parse(require("fs").readFileSync(process.argv[1])).some(e=>e.id==="print-studio"&&e.title))process.exit(1)' "$LOAD_STATE/snapshot.json"
    sha256sum "$LOAD_STATE/snapshot.json"
    timeout 30 "${c[@]}" create --pull never --no-build
    mkdir "$LOAD_STATE/node_modules"
    timeout 20 docker cp "$("${c[@]}" ps -aq browser)":/opt/node_modules/playwright-core "$LOAD_STATE/node_modules/"
    timeout 10 "${c[@]}" images > "$LOAD_STATE/images.txt"
    ;;
  prepare)
    [[ ${LOAD_DEDICATED_SLOT:-} == 1 && ! -e $LOAD_STATE/accounts.json ]]
    timeout 60 "${c[@]}" up --wait --no-build --pull never db
    timeout 60 "${c[@]}" run --rm --no-deps -T seed > "$LOAD_STATE/accounts.tmp"
    node -e 'if(JSON.parse(require("fs").readFileSync(process.argv[1])).length!==500)process.exit(1)' "$LOAD_STATE/accounts.tmp"
    mv "$LOAD_STATE/accounts.tmp" "$LOAD_STATE/accounts.json"
    ;&
  serve)
    [[ ${LOAD_DEDICATED_SLOT:-} == 1 && -s $LOAD_STATE/accounts.json ]]
    timeout 60 "${c[@]}" up -d --no-build --pull never smtp confirmations fpm api web browser entry
    web="http://$("${c[@]}" port entry 3000)"
    api="http://$("${c[@]}" port entry 8080)"
    timeout 45 bash -c 'until curl -fsS --max-time 3 "$1/api/events/print-studio/availability" | node -e "let s=\"\";process.stdin.on(\"data\",x=>s+=x).on(\"end\",()=>process.exit(JSON.parse(s).remaining===100?0:1))"; do sleep 1; done' _ "$web"
    curl -fsS --max-time 5 "$api/api/v1/events" | node -e 'let s="";process.stdin.on("data",x=>s+=x).on("end",()=>process.exit(JSON.parse(s).some(e=>e.id==="print-studio")?0:1))'
    ;;
  run)
    [[ ${LOAD_DEDICATED_SLOT:-} == 1 && -s $LOAD_STATE/accounts.json ]]
    export LOAD_COMPOSE_PROJECT=$project LOAD_ISOLATED=1 LOAD_EVENT_ID=print-studio
    export LOAD_ACCOUNTS_FILE="$LOAD_STATE/accounts.json" LOAD_OUTPUT="$LOAD_STATE/report.json"
    [[ ! -e $LOAD_OUTPUT ]]
    export NODE_PATH="$LOAD_STATE/node_modules" PATH="$PWD/infra/load32:$PATH"
    export LOAD_BROWSER_WS="ws://$("${c[@]}" port entry 9333)/load32"
    export LOAD_API_URL="http://$("${c[@]}" port entry 8080)/api/v1/events"
    export LOAD_WEB_URL="http://$("${c[@]}" port entry 3000)"
    timeout 300 node apps/web/tests/load-handoff.mjs
    ;;
  down)
    timeout 45 "${c[@]}" down -v
    ;;
  *) exit 2 ;;
esac
