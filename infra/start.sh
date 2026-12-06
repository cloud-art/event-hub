#!/bin/sh
set -eu
mode=${EVENTHUB_ENV-dev}
if [ -z "${EVENTHUB_ENV+x}" ] && [ -f .eventhub-env ]; then
    mode=$(cat .eventhub-env)
fi
case "$mode" in
    dev) export BITRIX_ACCEPT_LICENSE=1 EVENTHUB_DEV_ALIASES=1 LOGIN_HOST=localhost LOGIN_API_PORT=${LOGIN_API_PORT:-3182}; exec make login-localhost-up ;;
    prod) exec python3 infra/prod/start.py ;;
    *) echo 'Задайте EVENTHUB_ENV=dev или prod либо запишите режим в .eventhub-env.' >&2; exit 1 ;;
esac
