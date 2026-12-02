#!/bin/sh
set -eu
# Запускать только в отдельном проверочном клоне со своими томами.
case "${LOGIN_PROJECT:-}" in reviewroles-*) ;; *) exit 2;; esac
: "${LOGIN_CMS_PORT:?}" "${LOGIN_API_PORT:?}" "${LOGIN_WEB_PORT:?}"
export BITRIX_CONTENT_NETWORK="$LOGIN_PROJECT-bx-content"
catalog() {
    ${COMPOSE:-docker compose} -p "$LOGIN_PROJECT-bx-catalog" -f compose.yaml -f compose.bitrix-catalog.yaml -f infra/login/compose.yaml "$@"
}
snapshot() {
    catalog exec -T db psql -XAt -U eventhub -v ON_ERROR_STOP=1 -c "
        SELECT a.id,a.email,a.verified_at,r.role FROM accounts a LEFT JOIN staff_roles r ON r.account_id=a.id ORDER BY a.id;
        SELECT event_id,account_id FROM organizer_assignments WHERE account_id IS NOT NULL ORDER BY event_id;"
}
credentials() {
    sha256sum .local-login/account.json .local-login/organizer.json .local-login/admin.json
}
timeout 600 make login-up
timeout 120 make login-check
before=$(snapshot)
keys=$(credentials)
for file in .local-login/account.json .local-login/organizer.json .local-login/admin.json; do
    test "$(stat -c %a "$file")" = 600
done

# Подмена реквизитов и попытка заменить заполненное назначение должны завершиться отказом.
if error=$(catalog run -T --rm --no-deps --user "$(id -u):$(id -g)" \
    -v "$PWD/.local-login/admin.json:/state/organizer.json:ro" prepare 2>&1); then exit 1; fi
printf '%s' "$error" | grep -q 'Неверный формат локальных реквизитов'
if error=$(${COMPOSE:-docker compose} -p "$LOGIN_PROJECT-bx" --env-file apps/bitrix/.local/settings.env \
    -f apps/bitrix/compose.yaml exec -T -e REVIEW_ORGANIZER_ID=999999999 cms php83 -d short_open_tag=On \
    <infra/login/assign-organizer.php 2>&1); then exit 1; fi
printf '%s' "$error" | grep -q 'Назначение не изменено'
test "$(snapshot)" = "$before"
printf 'Конфликты идентичности и назначения отклонены.\n'

timeout 100 make login-down
# Проверяем сохранённые права до повторной подготовки аккаунтов или назначения.
catalog up -d --wait --wait-timeout 60 db
test "$(snapshot)" = "$before"
timeout 360 make login-up
timeout 120 make login-check
test "$(snapshot)" = "$before"
test "$(credentials)" = "$keys"
printf 'ID, подтверждения, роли, назначение и реквизиты сохранились.\n'
