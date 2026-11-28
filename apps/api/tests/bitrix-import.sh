#!/bin/sh
set -eu

# Только изолированный каталог: тест разрывает собственное соединение после COMMIT.
case ${BITRIX_PROJECT:-} in eventhub-sync-test*) ;; *) exit 1;; esac
catalog() {
    ${COMPOSE:-docker compose} -p "$BITRIX_PROJECT-catalog" -f compose.yaml -f compose.bitrix-catalog.yaml "$@"
}
snapshot() {
    catalog exec -T db psql -XAt -U eventhub -c 'SELECT id, published, content FROM events ORDER BY id'
}
sql() {
    catalog exec -T db psql -XAt -U eventhub -c "$1"
}
before=$(snapshot)
test -n "$before"
make bitrix-import
test "$(snapshot)" = "$before"
# Не передаём вызывающему результат: после записи соединение ещё держит блокировку.
catalog exec -T -e PGAPPNAME=eventhub_sync_check sync php -r \
    'register_shutdown_function(static function () { sleep(8); }); require "bin/sync.php";' >/dev/null &
client=$!
trap 'wait "$client" || :' EXIT
for n in 1 2 3 4 5; do
    pid=$(sql "SELECT pid FROM pg_stat_activity WHERE application_name='eventhub_sync_check' AND lower(query)='commit'")
    [ -z "$pid" ] || break
    sleep 1
done
test -n "$pid"
rc=0
catalog exec -T sync sh bin/sync.sh once || rc=$?
test "$rc" = 2
test "$(sql "SELECT pg_terminate_backend($pid)")" = t
make bitrix-import
test "$(snapshot)" = "$before"
echo "Пересечение запусков и повтор после разрыва соединения зафиксированной партии проверены."
