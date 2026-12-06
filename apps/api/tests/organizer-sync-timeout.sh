#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export CONTENT_SOURCE=bitrix
schema="organizer_test_$(php -r 'echo bin2hex(random_bytes(8));')"
sql() {
    php -r '$db=new PDO(getenv("DB_DSN"),getenv("DB_USER"),getenv("DB_PASSWORD")); $q=$db->query($argv[1]); if ($q->columnCount()) echo $q->fetchColumn();' "$1"
}
sql "CREATE SCHEMA $schema" >/dev/null
trap 'sql "DROP SCHEMA $schema CASCADE" >/dev/null; rm -rf "$tmp"' EXIT
export PGOPTIONS="-c search_path=$schema"
test "$(sql 'SELECT current_schema()')" = "$schema"
sql 'CREATE TABLE organizer_source(checked_at timestamptz)' >/dev/null
sql "CREATE TABLE events AS SELECT 'Опубликовано'::text AS title, true AS published" >/dev/null
# Подменяется только истечение таймаута импорта. Обработчик запускается без подмен.
cat >"$tmp/timeout" <<'SH'
#!/bin/sh
shift 3
if [ "$3" = --import ]; then
    php -r '$db=new PDO(getenv("DB_DSN"),getenv("DB_USER"),getenv("DB_PASSWORD"));
        $db->prepare("INSERT INTO organizer_source VALUES (?::timestamptz + ?::interval)")->execute([$argv[1],getenv("AGE")]);' "$4" || exit 1
    exit 124
fi
exec "$@"
SH
chmod +x "$tmp/timeout"
for AGE in '-1 second' '0 seconds' '1 second'; do
    export AGE
    sql 'TRUNCATE organizer_source' >/dev/null
    result=0
    PATH="$tmp:$PATH" sh bin/sync.sh once || result=$?
    test "$result" = 124
    expected=0
    if [ "$AGE" = '1 second' ]; then expected=1; fi
    test "$(sql 'SELECT count(checked_at) FROM organizer_source')" = "$expected"
    test "$(sql "SELECT count(*) FROM events WHERE published AND title='Опубликовано'")" = 1
done
echo 'Инварианты таймаута синхронизации: OK'
