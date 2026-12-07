#!/bin/sh
# notifications-http.sh <образ API>: payment-notifications-http.php на своём стенде; проект ehpay-nh-<суффикс> удаляется.
set -eu
cd "$(dirname "$0")"
export STAND_API_IMAGE=$1 PROJECT="ehpay-nh-$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')"
c() { docker compose -p "$PROJECT" -f notifications-http.compose.yaml "$@"; }
trap 'c down -v -t 3 >/dev/null 2>&1' EXIT
c up -d --wait api notifications gateway >/dev/null 2>&1
c exec -T api sh -c 'until php -r "exit(@file_get_contents(\"http://127.0.0.1:8080/api/v1/events\") === false ? 1 : 0);"; do sleep 1; done'
c exec -T api php -d zend.assertions=1 -d assert.exception=1 tests/payment-notifications-http.php
echo "payment-notifications-http.php: код 0 ($STAND_API_IMAGE)"
