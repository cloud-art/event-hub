#!/bin/sh
# Полный цикл проверки писем на новом стенде: run.sh <образ API>. Проект eh-regmail-<суффикс> удаляется после проверки.
set -eu
cd "$(dirname "$0")"
export MAIL_API_IMAGE=$1 PROJECT="eh-regmail-$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')"
export EXPORT_FILE="${TMPDIR:-/tmp}/$PROJECT-events.json"
python3 ../baseline/export.py "$EXPORT_FILE"
trap 'docker compose -p "$PROJECT" -f compose.yaml down -v >/dev/null 2>&1; rm -f "$EXPORT_FILE"' EXIT
docker compose -p "$PROJECT" -f compose.yaml up -d --wait >/dev/null 2>&1
echo "Проект $PROJECT, образ $MAIL_API_IMAGE"
sh mail-check.sh
