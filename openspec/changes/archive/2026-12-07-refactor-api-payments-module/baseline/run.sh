#!/bin/sh
# Полный цикл на новом стенде: run.sh <образ API> <каталог-результата> [load].
# Проект ehpay-<суффикс>; после снятия стенд удаляется (БД в tmpfs, томов нет).
# С третьим аргументом load после сценария выполняется замер приёма уведомлений (webhook-load.py) в <каталог>/load.json.
set -eu
cd "$(dirname "$0")"
image=$1 out=$2
export BASELINE_API_IMAGE="$image" BASELINE_DOUBLES_IMAGE="${BASELINE_DOUBLES_IMAGE:-ehpay-q7m3-doubles:local}"
export PROJECT="ehpay-$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')"
export EXPORT_FILE="${TMPDIR:-/tmp}/$PROJECT-events.json"
python3 export.py "$EXPORT_FILE"
trap 'docker compose -p "$PROJECT" -f compose.yaml down -v >/dev/null 2>&1; rm -f "$EXPORT_FILE"' EXIT
docker compose -p "$PROJECT" -f compose.yaml up -d --wait >/dev/null 2>&1
sh capture.sh "$out"
if [ "${3:-}" = load ]; then
    python3 -I webhook-load.py "http://$(docker compose -p "$PROJECT" -f compose.yaml port api 8080)" baseline-gateway-secret > "$out/load.json"
fi
docker compose -p "$PROJECT" -f compose.yaml logs --no-color notifications reconciliation refunds confirmations > "$out/workers.log" 2>&1 || true
