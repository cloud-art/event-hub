#!/bin/sh
set -eu
if [ "${APP_ENV:-}" = prod ] && [ "${1:-}" != once ]; then
    exec php bin/sync-loop.php
fi
while :; do
    started=$(date +%s)
    result=0
    generation=$(cat /tmp/bitrix-sync-generation 2>/dev/null || :)
    checked_at=$(timeout -k 2 5 php bin/sync.php --clock) || result=$?
    if [ "$result" != 0 ] || [ -z "$checked_at" ]; then
        case $result in
            2) status=busy ;;
            143|137|124) status=clock-timeout ;;
            *) status=clock-error; [ "$result" != 0 ] || result=1 ;;
        esac
        if [ "$result" != 2 ] && [ -n "$generation" ]; then
            timeout -k 2 5 php bin/sync.php --invalidate "$generation" || status="$status-invalidation-error"
        fi
    else
        timeout -k 2 25 php bin/sync.php --import "$checked_at" || result=$?
        case $result in
            0) status=ok ;;
            2) status=busy ;;
            3) status=stale ;;
            *)
                case $result in 143|137|124) status=timeout ;; *) status=error ;; esac
                timeout -k 2 5 php bin/sync.php --invalidate "${checked_at%|*}" || status="$status-invalidation-error"
                ;;
        esac
    fi
    printf 'start=%s status=%s seconds=%s last_success=%s\n' "$started" "$status" \
        "$(($(date +%s) - started))" "$(cat /tmp/bitrix-sync-last-success 2>/dev/null || echo -)"
    if [ "${1:-}" = once ]; then exit "$result"; fi
    sleep 20
done
