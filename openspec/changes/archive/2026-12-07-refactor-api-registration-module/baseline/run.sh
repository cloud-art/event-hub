#!/bin/sh
# Полный цикл снятия эталона на новом стенде: run.sh <образ API> <каталог-результата>.
# Проект eh-regmod-<суффикс>; после снятия стенд удаляется (БД в tmpfs, томов нет).
set -eu
cd "$(dirname "$0")"
image=$1 out=$2
export BASELINE_API_IMAGE="$image" PROJECT="eh-regmod-$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')"
export EXPORT_FILE="${TMPDIR:-/tmp}/$PROJECT-events.json"
python3 export.py "$EXPORT_FILE"
trap 'docker compose -p "$PROJECT" -f compose.yaml down -v >/dev/null 2>&1; rm -f "$EXPORT_FILE"' EXIT
docker compose -p "$PROJECT" -f compose.yaml up -d --wait >/dev/null 2>&1
sh capture.sh "$out"
