#!/bin/sh
# Вывод и коды выхода служебных команд на стенде `make up` (корневой compose.yaml):
# commands.sh <каталог-результата>. Нужен поднятый проект PROJECT (make up COMPOSE="docker compose -p $PROJECT").
# Последний шаг останавливает db и web; после него стенд нужно удалить.
set -u
out=$1
mkdir -p "$out"
cd "$(dirname "$0")/../../../../.."
dc() { docker compose -p "$PROJECT" "$@"; }
run() {
    name=$1; shift
    dc exec -T "$@" > "$out/$name.out" 2> "$out/$name.err"
    echo $? > "$out/$name.code"
}
run prepare-repeat api php bin/prepare.php
run check api php bin/check.php
# Миграции на томе демонстрации (БД после make up): первый запуск, повтор, изменённая применённая миграция.
run prod-migrate-demo-1 api php bin/prod-migrate.php
run prod-migrate-demo-2 api php bin/prod-migrate.php
dc exec -T db psql -XAt -U eventhub -d eventhub -c "SELECT count(*) FROM applied_migrations" > "$out/applied.count"
dc exec -T db psql -XAt -U eventhub -d eventhub -c "UPDATE applied_migrations SET digest='changed' WHERE name='001_events.sql'" >/dev/null
run prod-migrate-changed api php bin/prod-migrate.php
# Миграции на пустой БД.
dc exec -T db psql -XAt -U eventhub -d eventhub -c "DROP DATABASE IF EXISTS sf_empty" >/dev/null
dc exec -T db psql -XAt -U eventhub -d eventhub -c "CREATE DATABASE sf_empty" >/dev/null
run prod-migrate-empty-1 -e DB_DSN='pgsql:host=db;dbname=sf_empty' api php bin/prod-migrate.php
run prod-migrate-empty-2 -e DB_DSN='pgsql:host=db;dbname=sf_empty' api php bin/prod-migrate.php
dc exec -T db psql -XAt -U eventhub -d sf_empty -c "SELECT count(*) FROM applied_migrations" > "$out/applied-empty.count"
# Отказы: недоступный сайт и недоступная БД.
dc stop web >/dev/null 2>&1
run check-web-down api php bin/check.php
dc stop db >/dev/null 2>&1
run prepare-db-down api php bin/prepare.php
run prod-migrate-db-down api php bin/prod-migrate.php
