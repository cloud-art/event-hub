#!/usr/bin/env bash
set -euo pipefail
# Совпадения тега недостаточно: зависимости должны относиться к текущим манифестам.
image=$1 dir=$2
shift 2
expected=$(cd "$dir" && sha256sum "$@")
actual=$(timeout 20 docker run --pull never --rm --network none -w /app --entrypoint sha256sum "$image" "$@")
[[ $expected == "$actual" ]] || { echo "Не совпадают манифесты зависимостей: $image" >&2; exit 1; }
