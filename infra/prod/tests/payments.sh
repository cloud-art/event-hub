#!/bin/bash
set -euo pipefail
# Только отдельная демонстрационная CMS с dev-paid-meeting. Проект, БД и шлюз создаются на один прогон.
: "${TEST_CONTENT_NETWORK:?Укажите отдельную тестовую сеть Битрикса}"
umask 077
export TEST_STATE=$(mktemp -d)
export POSTGRES_PASSWORD=$(openssl rand -hex 24) EVENTHUB_DB_PASSWORD=$(openssl rand -hex 24)
export GATEWAY_SECRET=$(openssl rand -hex 24) GATEWAY_SHOP_ID=eventhub-shop
export BITRIX_STATUS_TOKEN=$(openssl rand -hex 32)
export GATEWAY_URL=http://gateway:8080 GATEWAY_PUBLIC_ORIGIN=https://pay.eventhub.test
export ACCOUNT_WEB_ORIGIN=https://web.eventhub.test ACCOUNT_API_ORIGIN=https://api.eventhub.test
export BITRIX_EXPORT_URL=http://export:8090/events UNLEASH_FEATURES_URL=http://flags/features.json
export UNLEASH_CLIENT_TOKEN=test REGISTRATION_EMPLOYEE_DOMAINS=staff.invalid SMTP_URL=smtp://relay:1025 MAIL_FROM=test@example.invalid
export COMPOSE_PARALLEL_LIMIT=1
compose=(docker compose --env-file /dev/null -p "eventhub-prod-audit-$(openssl rand -hex 5)" -f compose.prod.yaml -f infra/prod/tests/payments.compose.yaml)
cleanup() {
    "${compose[@]}" down -v --remove-orphans
    rm -f -- "$TEST_STATE/key" "$TEST_STATE/cert"
    rmdir "$TEST_STATE"
}
trap cleanup EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=pay.eventhub.test' \
    -addext 'subjectAltName=DNS:pay.eventhub.test' -keyout "$TEST_STATE/key" -out "$TEST_STATE/cert" 2>/dev/null
EVENTHUB_BLUE_API=$(docker build -q --build-arg PHP_RUNTIME=fpm apps/api)
export EVENTHUB_BLUE_API
"${compose[@]}" build gateway
"${compose[@]}" up -d --wait --wait-timeout 120 flags gateway pay-page relay http sync flag-sync \
    payment-notifications payment-reconciliation payment-refunds confirmations
"${compose[@]}" run --rm --no-deps -T -v "$TEST_STATE/cert:/run/test-ca:ro" \
    -v "$PWD/infra/prod/tests/payments.php:/opt/payments.php:ro" api php -d zend.assertions=1 /opt/payments.php
