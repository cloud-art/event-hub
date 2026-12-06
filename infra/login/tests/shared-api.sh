#!/bin/bash
set -euo pipefail
: "${BITRIX_CONTENT_NETWORK:?Укажите сеть работающего экспорта Битрикса}"
test -r .local-login/tls/ca.crt
read -r DEV_FREE_ID DEV_PAID_ID < "${DEV_MEETINGS_FILE:-.local-login/dev-meetings}"
export DEV_FREE_ID
export ACCOUNT_WEB_ORIGIN=https://web.eventhub.test ACCOUNT_API_ORIGIN=https://api.eventhub.test
export ACCOUNT_RECOVERY_WEB_ORIGIN="$ACCOUNT_WEB_ORIGIN"
export ACCOUNT_RECOVERY_REQUEST_PATH=/accounts/recovery/request ACCOUNT_RECOVERY_RESET_PATH=/accounts/recovery/reset
project="eh-shared-$(cat /proc/sys/kernel/random/uuid)"
compose() {
    docker compose -p "$project" -f compose.yaml -f compose.bitrix-catalog.yaml \
        -f infra/login/compose.yaml -f infra/login/tests/shared-api.compose.yaml "$@"
}
trap 'compose --profile tools --profile account-mail down -v --rmi local --remove-orphans' EXIT
for service in api web browser; do compose build "$service"; done
compose up -d --wait db
compose run --rm --no-deps init
compose run --rm --no-deps sync php bin/sync.php
compose up -d api web proxy sync participant-exports mailpit account-mail
compose exec -T api php -d zend.assertions=1 tests/accounts.php
compose exec -T api php -d zend.assertions=1 tests/account-events.php
# Реквизиты существуют только в канале между двумя процессами.
compose exec -T -e SHARED_API_FIXTURE=isolated api php < apps/api/tests/shared-api-fixture.php |
    compose run --rm -T --no-deps -e DEV_FREE_ID browser
