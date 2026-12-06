#!/bin/sh
set -eu
bx=${1:?Нужен wrapper отдельного чистого проекта}
project=${SEED_REVIEW_PROJECT:?Явно подтвердите имя одноразового Compose-проекта}
case "$project" in
    eventhub-sync-test-?*) ;;
    *) echo 'Допустим только одноразовый проект eventhub-sync-test-*.' >&2; exit 2;;
esac
case "$project" in *[!a-z0-9-]*) exit 2;; esac
# Пустая CMS может быть рабочей: проверяем работающие контейнеры и фактические тома.
for service in cms db; do
    id=$(sh "$bx" ps -q "$service")
    case "$id" in ''|*[!0-9a-f]*) exit 2;; esac
    mount=/www volume=www
    if [ "$service" = db ]; then mount=/var/lib/mysql volume=db; fi
    actual=$(timeout 10 docker inspect -f "{{index .Config.Labels \"com.docker.compose.project\"}}:{{index .Config.Labels \"com.docker.compose.service\"}}:{{range .Mounts}}{{if eq .Destination \"$mount\"}}{{.Type}}:{{.Name}}{{end}}{{end}}" "$id")
    [ "$actual" = "$project:$service:volume:${project}_$volume" ] &&
        [ "$(timeout 10 docker volume inspect -f '{{.Driver}}:{{len .Options}}:{{index .Labels "com.docker.compose.project"}}' "${project}_$volume")" = "local:0:$project" ] ||
        { echo "Не подтверждена принадлежность $service и тома проекту $project." >&2; exit 2; }
done
run() { sh "$bx" exec -T "$@" ; }
probe() { run cms php83 -d short_open_tag=On /audit/seed-review.php "$1"; }
seed() { run cms php83 -d short_open_tag=On /www/local/modules/eventhub.content/seed.php; }
dev() { run -e EVENTHUB_DEV_REGISTRATION=1 cms php83 -d short_open_tag=On /www/local/modules/eventhub.content/seed.php; }
test "$(probe clean)" = clean
if probe interrupt; then exit 1; else test "$?" = 37; fi
test "$(probe partial)" = partial
if probe interrupt; then exit 1; else test "$?" = 37; fi
test "$(probe legacy-partial)" = legacy-partial
run -e EVENTHUB_MANAGED_SEED=1 cms php83 -d short_open_tag=On /www/local/modules/eventhub.content/seed.php
run cms php83 -d short_open_tag=On /www/local/modules/eventhub.content/verify-seed.php
umask 077
backup=$(mktemp)
run db sh -ec 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump --single-transaction --no-tablespaces -ubx bx' > "$backup"
restore() {
    run db sh -ec 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -ubx bx' < "$backup" || return 1
    rm -- "$backup"
}
trap restore EXIT
test "$(probe edit)" = edit
seed
test "$(probe retained)" = retained
restore
trap - EXIT
run cms php83 -d short_open_tag=On /www/local/modules/eventhub.content/verify-seed.php
test "$(dev)" = 'dev-open-meeting dev-paid-meeting'
if [ "$#" = 2 ]; then
    sh "$bx" up -d --no-build export
    sh "$2" php bin/prod-migrate.php
    sh "$2" php bin/sync.php
    sh "$2" php -d zend.assertions=1 tests/seed-review.php before dev-open-meeting dev-paid-meeting
fi
test "$(probe expire)" = expire
seed
test "$(probe ordinary)" = ordinary
test "$(dev)" = 'dev-open-meeting-2 dev-paid-meeting-2'
test "$(dev)" = 'dev-open-meeting-2 dev-paid-meeting-2'
test "$(probe history)" = history
if [ "$#" = 2 ]; then
    sh "$2" php bin/sync.php
    sh "$2" php -d zend.assertions=1 tests/seed-review.php after dev-open-meeting-2 dev-paid-meeting-2
fi
printf '%s\n' 'Наполнение, прежний том, повтор и история двух выпусков проверены в CMS.'
