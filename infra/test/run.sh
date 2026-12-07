#!/bin/sh
# Изолированный прогон автотестов: make test (весь набор по доступному окружению)
# и make test-ci (метка ci). Проект eventhub-test-<суффикс> без портов хоста и томов
# удаляется после прогона; тома, сети и порты других проектов не затрагиваются.
set -eu
cd "$(dirname "$0")"
scope=${1:-local}
[ $# -eq 0 ] || shift
suffix=${EVENTHUB_TEST_SUFFIX:-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')}
project="eventhub-test-$suffix"
files="-f compose.yaml"
case "$scope" in
    ci)
        env_list=db,export-fixture
        export EVENTHUB_TEST_CI=1
        ;;
    local)
        env_list=db,export-fixture
        if [ "${EVENTHUB_TEST_WEB:-1}" = 1 ]; then
            env_list="$env_list,web"
            files="$files -f compose.web.yaml"
        fi
        if [ -f ../../product-test/doubles/Dockerfile ]; then
            env_list="$env_list,doubles,chaos"
            files="$files -f compose.doubles.yaml"
        else
            echo "product-test не получен: тесты с метками doubles и chaos будут пропущены." >&2
        fi
        ;;
    *)
        echo "Использование: $0 [local|ci] [аргументы PHPUnit]" >&2
        exit 2
        ;;
esac
export EVENTHUB_TEST_ENV="${EVENTHUB_TEST_ENV:-$env_list}" EVENTHUB_TEST_CI="${EVENTHUB_TEST_CI:-0}"
compose() {
    # shellcheck disable=SC2086
    docker compose -p "$project" $files --profile run "$@"
}
cleanup() {
    compose down --volumes --remove-orphans --timeout 5 >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
echo "Проект $project, окружение: $EVENTHUB_TEST_ENV" >&2
compose build --quiet
compose run --rm api-tests vendor/bin/phpunit "$@"
