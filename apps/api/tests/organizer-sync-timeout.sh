#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export CONTENT_SOURCE=bitrix ORGANIZER_TEST=isolated
tmp=$(mktemp -d)
schema="organizer_test_$(php -r 'echo bin2hex(random_bytes(8));')"
sql() {
    php -r '$db=new PDO(getenv("DB_DSN"),getenv("DB_USER"),getenv("DB_PASSWORD")); $q=$db->query($argv[1]); if ($q->columnCount()) echo $q->fetchColumn();' "$1"
}
sql "CREATE SCHEMA $schema"
trap 'sql "DROP SCHEMA $schema CASCADE"; rm -rf "$tmp"' EXIT
export PGOPTIONS="-c search_path=$schema"
test "$(sql 'SELECT current_schema()')" = "$schema"
php -d zend.assertions=1 tests/organizer.php init
export BITRIX_EXPORT_URL="$tmp/batch"
card='[{"id":"print-studio","title":"Test","city":"Test","venue":"Test","description":"Test","startsAt":"2100-01-01T10:00:00+00:00","timezone":"UTC","program":[],"speakers":[],"published":true,"organizerId":"1","assignmentVersion":1}]'
printf '%s' "$card" >"$tmp/batch"
sh bin/sync.sh once
job=$(sql "INSERT INTO participant_exports(event_id,account_id,include_cancelled,state,csv) VALUES ('print-studio',1,false,'ready','test-csv') RETURNING id")
old=$(php bin/sync.php --clock)
mkfifo "$tmp/source"
BITRIX_EXPORT_URL="$tmp/source" sh bin/sync.sh once &
reader=$!
# Открытие FIFO завершается только когда импорт дошёл до чтения источника.
exec 3>"$tmp/source"
php -d zend.assertions=1 tests/organizer.php live-import "$job" 3>&-
printf '%s' "$card" | sed 's/"assignmentVersion":1/"assignmentVersion":2/' >&3
exec 3>&-
wait "$reader"
current=$(php bin/sync.php --clock)
test "${current%%|*}" = 2
php bin/sync.php --invalidate "${old%|*}"
php -d zend.assertions=1 tests/organizer.php live-import "$job"
# Даже если версия совпала, устаревшая отметка не даёт права на очистку.
php bin/sync.php --invalidate '2|2000-01-01 00:00:00+00'
test "$(sql 'SELECT count(checked_at) FROM organizer_source')" = 1
cat >"$tmp/timeout" <<'SH'
#!/bin/sh
shift 3
if [ "$3" = "$FAIL" ]; then
    if [ -n "${NEWER:-}" ]; then
        php -r '$db=new PDO(getenv("DB_DSN"),getenv("DB_USER"),getenv("DB_PASSWORD"));
            $db->exec("UPDATE organizer_source SET version=version+1,checked_at=clock_timestamp()");'
    fi
    echo 'неполный ответ'
    exit 124
fi
exec "$@"
SH
chmod +x "$tmp/timeout"
for FAIL in --clock --import; do
    export FAIL
    for NEWER in '' yes; do
        export NEWER
        next=$(sql 'SELECT version+1 FROM organizer_source')
        printf '%s' "$card" | sed "s/\"assignmentVersion\":1/\"assignmentVersion\":$next/" >"$tmp/batch"
        sh bin/sync.sh once
        rc=0
        log=$(PATH="$tmp:$PATH" sh bin/sync.sh once) || rc=$?
        test "$rc" = 124
        case "$FAIL:$log" in --clock:*status=clock-timeout*|--import:*status=timeout*) ;; *) exit 1;; esac
        expected=0
        if [ -n "$NEWER" ]; then expected=1; fi
        test "$(sql 'SELECT count(checked_at) FROM organizer_source')" = "$expected"
        test "$(sql 'SELECT count(*) FROM events WHERE published')" = 1
    done
done
echo 'Доступ к API и CSV во время импорта и обе границы таймаута проверены.'
