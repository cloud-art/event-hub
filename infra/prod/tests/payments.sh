#!/bin/bash
set -euo pipefail
# Исходный HTTP-снимок не изменяется. В сеть источника не входит ни один сервис.
: "${TEST_EXPORT_SNAPSHOT:?Укажите файл учебного HTTP-экспорта}"
test -s "$TEST_EXPORT_SNAPSHOT"
umask 077
export TEST_STATE=$(mktemp -d)
mkdir "$TEST_STATE/export"
cp -- "$TEST_EXPORT_SNAPSHOT" "$TEST_STATE/export/events"
chmod 755 "$TEST_STATE/export"
chmod 444 "$TEST_STATE/export/events"
sha256sum "$TEST_STATE/export/events"
DEV_PAID_ID=$(python3 -c '
import json, re, sys
events = json.load(open(sys.argv[1]))
print(max((int(m[1] or 1), e["id"]) for e in events
          if (m := re.fullmatch(r"dev-paid-meeting(?:-([0-9]+))?", e["id"])))[1])
' "$TEST_STATE/export/events")
export POSTGRES_PASSWORD=$(openssl rand -hex 24) EVENTHUB_DB_PASSWORD=$(openssl rand -hex 24)
export GATEWAY_SECRET=$(openssl rand -hex 24) GATEWAY_SHOP_ID=eventhub-shop
export BITRIX_STATUS_TOKEN=$(openssl rand -hex 32)
export GATEWAY_URL=http://gateway:8080 GATEWAY_PUBLIC_ORIGIN=https://pay.eventhub.test
export ACCOUNT_WEB_ORIGIN=https://eventhub.test ACCOUNT_API_ORIGIN=https://api.eventhub.test
export BITRIX_EXPORT_URL=http://export:8090/events UNLEASH_FEATURES_URL=http://flags/features.json
export UNLEASH_CLIENT_TOKEN=test REGISTRATION_EMPLOYEE_DOMAINS=staff.invalid SMTP_URL=smtp://relay:1025 MAIL_FROM=test@example.invalid
export COMPOSE_PARALLEL_LIMIT=1
compose=(docker compose --env-file /dev/null -p "eventhub-prod-audit-$(openssl rand -hex 5)" -f compose.prod.yaml -f infra/prod/tests/payments.compose.yaml)
cleanup() {
    "${compose[@]}" down -v --remove-orphans
    rm -f -- "$TEST_STATE/key" "$TEST_STATE/cert" "$TEST_STATE/export/events" "$TEST_STATE/export/phase" "$TEST_STATE/export/next"
    rmdir "$TEST_STATE/export"
    rmdir "$TEST_STATE"
}
trap cleanup EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=pay.eventhub.test' \
    -addext 'subjectAltName=DNS:api.eventhub.test,DNS:pay.eventhub.test' -keyout "$TEST_STATE/key" -out "$TEST_STATE/cert" 2>/dev/null
EVENTHUB_BLUE_API=${TEST_API_IMAGE:-$(docker build -q --build-arg PHP_RUNTIME=fpm apps/api)}
export EVENTHUB_BLUE_API
docker run --rm -i --network none --entrypoint php "$EVENTHUB_BLUE_API" -r '
    require "/app/vendor/autoload.php";
    try { \App\Content\EventBatch::parse(stream_get_contents(STDIN), fullBitrix: true); }
    catch (Throwable $e) { fwrite(STDERR, "Нужен актуальный полный HTTP-экспорт Битрикса: ".$e->getMessage()."\n"); exit(1); }
' < "$TEST_STATE/export/events"
"${compose[@]}" build gateway
"${compose[@]}" up -d --wait --wait-timeout 120 export flags gateway pay-page relay http sync flag-sync \
    payment-notifications payment-reconciliation payment-refunds confirmations
"${compose[@]}" run --rm --no-deps -T -e DEV_PAID_ID="$DEV_PAID_ID" -v "$TEST_STATE/cert:/run/test-ca:ro" \
    -v "$PWD/infra/prod/tests/payments.php:/opt/payments.php:ro" api php -d zend.assertions=1 /opt/payments.php
"${compose[@]}" run --rm --no-deps -T -v "$TEST_STATE/cert:/run/test-ca:ro" \
    -v "$TEST_STATE/export:/fixture" -v "$PWD/infra/prod/tests/payments-minute.php:/opt/minute.php:ro" \
    api php -d zend.assertions=1 /opt/minute.php
