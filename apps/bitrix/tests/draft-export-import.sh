#!/bin/sh
set -eu

# Запуск из корня на уже подготовленном изолированном стенде.
case ${BITRIX_PROJECT:-} in eventhub-sync-test*) ;; *) exit 2;; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export_packet() {
    timeout 45 docker compose -p "$BITRIX_PROJECT" --env-file apps/bitrix/.local/settings.env -f apps/bitrix/compose.yaml \
        run --rm --no-deps --pull never -T -e ISOLATED_AUDIT_TEST=1 \
        -v "$PWD/apps/bitrix/tests/draft-export.php:/tmp/draft-export.php:ro" \
        cms php83 -d short_open_tag=On /tmp/draft-export.php "$1"
}
export_packet mixed >"$tmp/packets"
for mode in identity version; do
    rc=0
    export_packet "$mode" >"$tmp/out" 2>"$tmp/error" || rc=$?
    test "$rc" = 1 && test ! -s "$tmp/out" || exit 1
    case $mode in
        identity) reason='Недостоверный идентификатор';;
        version) reason='Источник назначений организаторов недоступен';;
    esac
    grep -Fq "Не удалось выгрузить мероприятия: $reason" "$tmp/error"
done
timeout 60 docker compose -p "$BITRIX_PROJECT-catalog" -f compose.yaml -f compose.bitrix-catalog.yaml \
    run --rm --no-deps --pull never -T -e ISOLATED_AUDIT_TEST=1 \
    -v "$PWD/apps/api/tests/bitrix-draft-import.php:/app/tests/bitrix-draft-import.php:ro" \
    -v "$PWD/apps/api/src:/app/src:ro" -v "$PWD/apps/api/migrations:/app/migrations:ro" \
    sync php -d zend.assertions=1 -d assert.exception=1 tests/bitrix-draft-import.php <"$tmp/packets"
