#!/bin/bash
set -euo pipefail
umask 077
export TEST_STATE=$(mktemp -d)
export EVENTHUB_ENV=prod EVENTHUB_PROD_PROJECT=eventhub-prod-test-$(openssl rand -hex 5)
export POSTGRES_PASSWORD=$(openssl rand -hex 24) EVENTHUB_DB_PASSWORD=$(openssl rand -hex 24)
export ACCOUNT_WEB_ORIGIN=https://web.eventhub.test ACCOUNT_API_ORIGIN=https://api.eventhub.test
export BITRIX_EXPORT_URL=http://upstream/events.json SMTP_URL=smtp://relay:1025 MAIL_FROM=demo@example.invalid
export BITRIX_STATUS_TOKEN=$(openssl rand -hex 32)
export UNLEASH_FEATURES_URL=http://upstream/features.json UNLEASH_CLIENT_TOKEN=test REGISTRATION_EMPLOYEE_DOMAINS=staff.invalid
export GATEWAY_URL=http://gateway:8080 GATEWAY_PUBLIC_ORIGIN=https://pay.eventhub.test GATEWAY_SHOP_ID=test GATEWAY_SECRET=test
export PROD_API_PORT=${TEST_API_PORT:-18280} PROD_WEB_PORT=${TEST_WEB_PORT:-13280}
fixture=(docker compose -p "$EVENTHUB_PROD_PROJECT" -f infra/prod/tests/fixture.yaml)
prod=(docker compose -p "$EVENTHUB_PROD_PROJECT" -f compose.prod.yaml)
cleanup() {
    if [ "$?" != 0 ]; then
        "${prod[@]}" ps -a
        "${prod[@]}" logs --tail=15 init api http web sync account-mail
    fi
    "${prod[@]}" down -v --remove-orphans
    rm -rf -- "$TEST_STATE"
}
trap cleanup EXIT
mkdir "$TEST_STATE/tls"
python3 infra/prod/tests/bitrix_fixture.py "$TEST_STATE/events.json"
chmod 644 "$TEST_STATE/events.json"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=EventHub test' \
    -addext 'subjectAltName=DNS:api.eventhub.test,DNS:web.eventhub.test' \
    -keyout "$TEST_STATE/tls/key" -out "$TEST_STATE/tls/ca.crt" 2>/dev/null
"${fixture[@]}" up -d
make
EVENTHUB_BLUE_API=$(docker inspect -f '{{.Image}}' "$("${prod[@]}" ps -q api)")
export EVENTHUB_BLUE_API
snapshot() {
    "${prod[@]}" exec -T db psql -U postgres -d eventhub -Atc \
        "select (select count(*) from applied_migrations), (select count(*) from events), (select count(*) from accounts)"
}
before=$(snapshot)
# Снятие ещё не публиковавшегося черновика не создаёт строку events.
[[ $before =~ ^[1-9][0-9]*\|2\|0$ ]] || { echo "Неожиданное состояние до входа: $before"; exit 1; }
# Используем штатную подготовку только в проверке: создаёт аккаунты через API и подтверждает письма.
"${prod[@]}" run --rm --no-deps -T --user "$(id -u):$(id -g)" -e MAILPIT_URL=http://relay:8025 \
    -v "$TEST_STATE:/state" -v "$PWD/infra/login/prepare.php:/opt/prepare.php:ro" api php /opt/prepare.php
after=$(snapshot)
[[ $after == "${before%|0}|3" ]]
docker build -q -t "$EVENTHUB_PROD_PROJECT-browser" infra/login/browser
docker run --rm --network "${EVENTHUB_PROD_PROJECT}_default" --user "$(id -u):$(id -g)" \
    -v "$TEST_STATE/tls/ca.crt:/run/local-ca.crt:ro" -v "$TEST_STATE/account.json:/run/account.json:ro" \
    -v "$PWD/infra/prod/tests/browser.cjs:/opt/check.cjs:ro" "$EVENTHUB_PROD_PROJECT-browser" check
"${fixture[@]}" stop upstream
if "${prod[@]}" exec -T sync php bin/sync.php; then exit 1; fi
[[ $(snapshot) == "$after" ]]
"${fixture[@]}" start upstream
make
[[ $(snapshot) == "$after" ]]
"${prod[@]}" exec -T api php -r '
    $r=stream_context_create(["http"=>["method"=>"OPTIONS","header"=>"Origin: http://localhost:3181","ignore_errors"=>true]]);
    file_get_contents("http://http:8080/api/v1/sessions/browser",false,$r);
    if(!str_contains(http_get_last_response_headers()[0],"403"))exit(1);'
printf 'HTTPS-вход, подтверждение писем, импорт и повторный запуск проверены.\n'
