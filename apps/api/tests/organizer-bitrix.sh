#!/bin/sh
set -eu
# Оба контейнера должны принадлежать новому изолированному проекту.
: "${TEST_PROJECT:?}" "${TEST_API_CONTAINER:?}" "${TEST_CMS_CONTAINER:?}"
case "$TEST_PROJECT" in orgcheck-*) ;; *) exit 2;; esac
for container in "$TEST_API_CONTAINER" "$TEST_CMS_CONTAINER"; do
    test "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$container")" = "$TEST_PROJECT"
done
api() { docker exec -e ORGANIZER_TEST=isolated "$TEST_API_CONTAINER" php -d zend.assertions=1 "$@"; }
assign() { docker exec -i -e ORGANIZER_TEST=isolated -e TEST_ASSIGNMENT="$1" "$TEST_CMS_CONTAINER" php83 -d short_open_tag=On <apps/bitrix/tests/organizer-assignment.php; }
api tests/organizer.php init
docker exec "$TEST_CMS_CONTAINER" php83 -d short_open_tag=On /www/local/modules/eventhub.content/seed.php
assign 1
api bin/sync.php
api tests/organizer.php export
start=$(date +%s)
assign 2
api bin/sync.php
api tests/organizer.php replaced
test "$(($(date +%s)-start))" -le 60
assign ''
api bin/sync.php
api tests/organizer.php revoked
api tests/organizer.php freshness
assign bad-id
if api bin/sync.php; then exit 1; fi
api tests/organizer.php unknown
