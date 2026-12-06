#!/usr/bin/env bash
set -euo pipefail
mode=${1:-normal}
[[ $# -le 1 && ( $mode == normal || $mode == restart ) || $# == 2 && $mode == restart && $2 == equal ]] || exit 2
cd "$(dirname "$0")"
project=eh-refund-$(openssl rand -hex 12)
export AUDIT_DB_PASSWORD=$(openssl rand -hex 24)
export AUDIT_GATEWAY_SECRET=$(openssl rand -hex 32)
export COMPOSE_PARALLEL_LIMIT=1
c=(docker compose --env-file /dev/null -p "$project" -f late-refund.compose.yaml)
cleanup() {
    local status=$?
    trap - EXIT
    timeout 60 "${c[@]}" down -v -t 3 || status=1
    if timeout 10 docker image inspect "$project-api:local" >/dev/null 2>&1; then
        timeout 20 docker image rm "$project-api:local" >/dev/null || status=1
    fi
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [[ -n ${AUDIT_PHP_IMAGE:-} ]]; then
    export AUDIT_ROOT=$(realpath ../../..)
    bash check-deps.sh "$AUDIT_PHP_IMAGE" "$AUDIT_ROOT/apps/api" composer.json composer.lock
    c+=(-f local-php.compose.yaml -f local-refund.compose.yaml)
else
    timeout 480 "${c[@]}" build init
fi
timeout 90 "${c[@]}" up -d --no-build api gateway notifications refunds
timeout 40 "${c[@]}" exec -T gateway sh -ec 'until wget -qO /dev/null http://127.0.0.1:8080/health; do sleep 1; done'
# Продолжаем тест в том же PHP-процессе, заменяем только обработчик возврата.
restarted=0
shopt -s lastpipe
timeout 240 "${c[@]}" exec -T api php -d zend.assertions=1 tests/late-payment-after-start.php "$mode" "${2:-}" |
while IFS= read -r line; do
    printf '%s\n' "$line"
    if [[ $mode == restart && $line == RESTART_REFUNDS ]]; then
        timeout 25 "${c[@]}" restart -t 0 refunds
        restarted=1
    fi
done
[[ $mode != restart || $restarted == 1 ]]
if [[ $# -lt 2 ]]; then
    timeout 40 "${c[@]}" exec -T api php -d zend.assertions=1 tests/rescheduled-payment-boundary.php
fi
