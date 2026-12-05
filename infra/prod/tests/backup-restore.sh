#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
state=$(mktemp -d)
export BACKUP_PASSWORD=$(openssl rand -hex 24)
compose=(docker compose --env-file /dev/null -p "eh-backup-$(openssl rand -hex 8)" -f backup.compose.yaml)
cleanup() {
    "${compose[@]}" down -v --remove-orphans
    rm -f -- "$state/before" "$state/after"
    rmdir "$state"
}
trap cleanup EXIT
db() { "${compose[@]}" exec -T db "$@"; }
app() { "${compose[@]}" run --rm -T --no-deps app php "$@"; }
"${compose[@]}" build app
"${compose[@]}" up -d --wait --wait-timeout 90 db
app bin/prod-migrate.php
app /opt/backup-fixture.php seed
app /opt/backup-fixture.php > "$state/before"
db pg_dump -U eventhub -d eventhub --format=custom --file=/tmp/eventhub.dump
db createdb -U postgres --template=template0 --owner=eventhub restored
db pg_restore -U eventhub --single-transaction --exit-on-error -d restored /tmp/eventhub.dump
"${compose[@]}" run --rm -T --no-deps -e 'DB_DSN=pgsql:host=db;dbname=restored' app \
    php /opt/backup-fixture.php > "$state/after"
cmp "$state/before" "$state/after"
printf 'Совпали журнал миграций, карточка, бронь, подтверждённый платёж 2,50 руб., группа, запись, место и задание письма; возвратов нет.\n'
