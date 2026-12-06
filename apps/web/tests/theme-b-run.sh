#!/bin/sh
set -eu
root=$(git rev-parse --show-toplevel)
refs=openspec/changes/align-theme-b-with-client-requirements/review/baseline
out=$(mktemp -d "${TMPDIR:-/tmp}/eventhub-theme-b-XXXXXX")
echo "Каталог результатов: $out"
script=tests/theme-b-baselines.cjs
if [ "${1:-}" = --organizer ]; then
  script=tests/organizer-browser.cjs
  shift
fi
if [ -n "${CHROMIUM:-}" ] && [ -n "${PLAYWRIGHT_CORE:-}" ]; then
  cd "$root/apps/web"
  export SHOTS="$out" CONTENT_SOURCE=bitrix APP_ENV=local ACCOUNT_LOCALHOST_LOGIN=1
  export WEB_URL=http://127.0.0.1:3080 ACCOUNT_API_ORIGIN=http://127.0.0.1:3081
  export ACCOUNT_WEB_ORIGIN="$WEB_URL" API_BASE_URL="$ACCOUNT_API_ORIGIN"
  case "${1:-}" in
    --render-control|--negative-control) exec timeout 45 node tests/theme-b-baselines.cjs "$@" ;;
  esac
  node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3080 >"$out/next.log" 2>&1 &
  server=$!
  trap 'kill "$server" 2>/dev/null || :; wait "$server" || :' EXIT
  for _ in $(seq 1 50); do
    kill -0 "$server" || exit 1
    if grep -q 'Ready in' "$out/next.log"; then break; fi
    sleep .1
  done
  grep -q 'Ready in' "$out/next.log" || exit 1
  timeout 135 node "$script" "$@"
  exit $?
fi
timeout 150 docker run --rm --init --network none --user "$(id -u):$(id -g)" \
  -v "$root/apps/web:/repo/apps/web:ro" \
  -v "$root/prototypes:/repo/prototypes:ro" \
  -v "$root/infra/source/events.json:/repo/infra/source/events.json:ro" \
  -v "$root/$refs:/repo/$refs:ro" -v "$out:/shots" \
  -v /usr/share/fonts/truetype:/usr/local/share/fonts/control:ro \
  -e SHOTS=/shots -e HOME=/tmp -e CONTENT_SOURCE=bitrix -e APP_ENV=local \
  -e ACCOUNT_LOCALHOST_LOGIN=1 -e ACCOUNT_WEB_ORIGIN=http://127.0.0.1:3080 \
  -e WEB_URL=http://127.0.0.1:3080 -e API_BASE_URL=http://127.0.0.1:3081 \
  -e ACCOUNT_API_ORIGIN=http://127.0.0.1:3081 -w /repo/apps/web \
  --entrypoint sh eventhub-login-bx-catalog-browser -c '
    node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3080 >/shots/next.log 2>&1 &
    server=$!
    for _ in $(seq 1 50); do
      kill -0 "$server" || exit 1
      grep -q "Ready in" /shots/next.log && break
      sleep .1
    done
    grep -q "Ready in" /shots/next.log || exit 1
    exec timeout 135 node "$@"
  ' sh "$script" "$@"
