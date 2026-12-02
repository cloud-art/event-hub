#!/bin/sh
set -eu
: "${TEST_PROJECT:?}" "${TEST_API_CONTAINER:?}" "${TEST_CMS_CONTAINER:?}"
case "$TEST_PROJECT" in orgcheck-*) ;; *) exit 2;; esac
for container in "$TEST_API_CONTAINER" "$TEST_CMS_CONTAINER"; do
    test "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$container")" = "$TEST_PROJECT"
done
assign() { docker exec -i -e ORGANIZER_TEST=isolated -e TEST_ASSIGNMENT="$1" "$TEST_CMS_CONTAINER" php83 -d short_open_tag=On <apps/bitrix/tests/organizer-assignment.php; }
assign 1
# Первый проход синхронизации открывает доступ, следующий должен его отозвать.
docker exec "$TEST_API_CONTAINER" timeout 52 sh bin/sync.sh &
worker=$!
trap 'wait "$worker" || :' EXIT
docker exec -e ORGANIZER_TEST=isolated "$TEST_API_CONTAINER" php -d zend.assertions=1 tests/organizer.php wait-ready
start=$(date +%s)
assign 2
docker exec -e ORGANIZER_TEST=isolated "$TEST_API_CONTAINER" php -d zend.assertions=1 tests/organizer.php wait-denied
elapsed=$(($(date +%s)-start))
test "$elapsed" -le 60
printf 'От изменения назначения до отказа: %s с.\n' "$elapsed"
api() { docker exec -e ORGANIZER_TEST=isolated "$TEST_API_CONTAINER" php -d zend.assertions=1 "$@"; }
api tests/organizer.php overflow
api bin/participant-exports.php --once
api tests/organizer.php overflow-result
