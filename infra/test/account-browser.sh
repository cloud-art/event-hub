#!/bin/sh
# Браузерный сценарий кабинета (REG-005, API-001, UI-003) на отдельном стенде:
# apps/web/tests/account-events.cjs — подтверждение адреса по письму из Mailpit, вход с карточки
# с возвратом на неё, запись коллеги, кабинет, доступ к трансляции, время, выход, повтор после ошибки;
# затем account-browser-bearer.php — Bearer-клиент читает те же участия, что cookie-сессия.
# Проект eh-account-browser-<суффикс> без портов хоста и томов удаляется после прогона.
# Нужны образы make test (собираются при отсутствии) и Docker с Compose v2.
set -eu
cd "$(dirname "$0")"
suffix=$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
project="eh-account-browser-$suffix"
ACCOUNT_BROWSER_DIR=$(mktemp -d "${TMPDIR:-/tmp}/eh-account-browser.XXXXXX")
export ACCOUNT_BROWSER_DIR
compose() { docker compose -p "$project" -f account-browser.compose.yaml --profile run "$@"; }
cleanup() {
    compose down --volumes --remove-orphans --timeout 5 >/dev/null 2>&1 || true
    rm -r -- "${ACCOUNT_BROWSER_DIR:?}"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
echo "Проект $project" >&2

# Экспорт с одним бесплатным онлайн-мероприятием: запись открыта, 12:00 по Москве.
cat > "$ACCOUNT_BROWSER_DIR/events.json" <<'EOF'
[{"organizerId": null, "assignmentVersion": 4000000000000000001, "id": "account-lesson", "published": true,
  "title": "Онлайн-встреча", "city": "Москва", "startsAt": "2030-06-14T12:00:00+03:00", "theme": "Встреча",
  "timezone": "Europe/Moscow", "description": "Встреча для проверки кабинета.", "venue": "Онлайн",
  "program": ["Обсуждение"], "price": "0", "catalogPoster": null, "registrationOpensAt": "2020-01-01T09:00:00+03:00",
  "streamUrl": "https://stream.example.invalid/account-lesson", "format": "online", "speakers": ["Анна Белова"],
  "contentRevision": "0000000000000000000000000000000000000000000000000000000000000001"}]
EOF
mkdir "$ACCOUNT_BROWSER_DIR/tls"
compose build --quiet
# Самоподписанный сертификат прокси: браузер сценария принимает его (ignoreHTTPSErrors).
docker run --rm --user "$(id -u):$(id -g)" -v "$ACCOUNT_BROWSER_DIR/tls:/out" --entrypoint php eventhub-test-stack-api:local -r '
    $key = openssl_pkey_new(["private_key_bits" => 2048]);
    $cert = openssl_csr_sign(openssl_csr_new(["commonName" => "web.eventhub.test"], $key), null, $key, 2);
    openssl_x509_export_to_file($cert, "/out/server.crt") && openssl_pkey_export_to_file($key, "/out/server.key") || exit(1);'
chmod 644 "$ACCOUNT_BROWSER_DIR/tls/server.key"
compose up -d --wait db export api mailpit account-mail web proxy
# Снимок флагов Unleash: бесплатная запись открыта всем (как после bin/registration-flags.php).
compose exec -T db psql -XAtq -U eventhub_test -d eventhub_test -v ON_ERROR_STOP=1 -c "INSERT INTO registration_flag_snapshot VALUES (true,
    '{\"version\":1,\"features\":[{\"name\":\"free-registration-public\",\"enabled\":true,\"strategies\":[{\"name\":\"default\",\"parameters\":{}}]}]}')
    ON CONFLICT(singleton) DO UPDATE SET config=excluded.config"
compose run --rm --no-deps browser
compose exec -T api php < account-browser-bearer.php
