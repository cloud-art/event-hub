#!/bin/sh
# Из корня: sh infra/prod/tests/catalog-33-local.sh > /tmp/33.json
set -eu
p="eh33-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
n=${NETWORK:-eventhub-login-bx-catalog_default}
t="$PWD/infra/prod/tests"
web=${WEB_IMAGE:-eventhub-prod-test-3feb18468b-web:latest}
browser=${BROWSER_IMAGE:-eventhub-prod-test-3feb18468b-browser:latest}
cleanup() {
  docker ps -aq --filter "label=eventhub.audit33=$p" | xargs -r docker rm -fv >&2
}
trap cleanup EXIT
trap 'exit 130' INT TERM
start() {
  name=$1; shift
  docker run --pull=never -d --label "eventhub.audit33=$p" --network "$n" --name "$p-$name" "$@" >&2
}
start fixture -v "$t/catalog-33-boundary.cjs:/test.cjs:ro" node:22-alpine node /test.cjs
for side in real fixture; do
  api=${API_INTERNAL:-http://api:8080}
  if [ "$side" = fixture ]; then api="http://$p-fixture:8080"; fi
  start "web-$side" -e CONTENT_SOURCE=bitrix -e API_BASE_URL="$api" -e ACCOUNT_API_ORIGIN=https://audit.invalid "$web"
done
docker run --pull=never --rm --name "$p-browser" --label "eventhub.audit33=$p" --network "$n" \
  -v "$t:/checks:ro" -e WEB_URL="http://$p-web-real:3000" -e FIXTURE_URL="http://$p-web-fixture:3000" \
  -e API_BASE_URL="${API_INTERNAL:-http://api:8080}" -e WEB_IMAGE_ID="$(docker image inspect -f '{{.Id}}' "$web")" \
  --entrypoint node "$browser" /checks/catalog-33-local.cjs "$@"
