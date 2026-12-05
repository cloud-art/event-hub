#!/bin/sh
set -eu
if [ "${APP_ENV:-}" = prod ] && [ "${1:-}" != once ]; then
    exec php bin/sync-loop.php
fi
while :; do
    started=$(date +%s)
    result=0
    timeout -k 2 25 php bin/sync.php || result=$?
    case $result in
        0) status=ok ;;
        2) status=busy ;;
        143|137|124) status=timeout ;;
        *) status=error ;;
    esac
    printf 'start=%s status=%s seconds=%s last_success=%s\n' "$started" "$status" \
        "$(($(date +%s) - started))" "$(cat /tmp/bitrix-sync-last-success 2>/dev/null || echo -)"
    if [ "${1:-}" = once ]; then exit "$result"; fi
    sleep 20
done
