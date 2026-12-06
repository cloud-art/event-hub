# Учебный пик 3.2

Из корня репозитория: `infra/load32/stand.sh stage`. Команда берёт экспорт учебного Битрикса, создаёт отдельный проект без запуска и печатает приватный каталог состояния. Только в выделенный слот:

```bash
set -eu
export LOAD_STATE=/tmp/eh-load32-XXXXXXXX  # подставить каталог stage
export LOAD_DEDICATED_SLOT=1
export DEPS="eventhub-load32-deps:$(sha256sum apps/web/package-lock.json | cut -d' ' -f1)"
timeout 360 docker build --target base -t "$DEPS" apps/web
export LOAD_WEB_IMAGE="$(basename "$LOAD_STATE" | tr '[:upper:]' '[:lower:]')-web:current"
export BUILT_SOURCE_SHA256="$(cd apps/web && tar --sort=name --mtime=@0 --owner=0 --group=0 -cf - app pages features lib components package.json package-lock.json next.config.mjs postcss.config.mjs tsconfig.json proxy.ts instrumentation-client.ts | sha256sum | cut -d' ' -f1)"
timeout 360 docker build --build-arg DEPS="$DEPS" --pull=false --network=none --iidfile "$LOAD_STATE/web.id" \
  -f infra/load32/web.Dockerfile -t "$LOAD_WEB_IMAGE" apps/web
infra/load32/stand.sh prepare "$LOAD_STATE"
infra/load32/stand.sh run "$LOAD_STATE"
node infra/load32/evidence.mjs "$LOAD_STATE" "$LOAD_STATE/evidence.json"
timeout 100 node infra/load32/rate-check.mjs "$LOAD_STATE" "$LOAD_STATE/rate.json"
```

Первый `docker build` готовит зависимости через `npm ci` из текущего lock-файла и может потребовать сеть. Только второй шаг собирает приложение без сети. Образ `DEPS` обязателен: перед использованием `node_modules` сборка сверяет оба файла `package*.json` с текущими.

Для отдельной проверки лимита аккаунты A и B должны быть вне своего предыдущего 60-секундного окна. Выбранные аккаунты делают свою единственную попытку в первой половине пика. База должна оставаться полной. Перед удалением проверить и перенести обезличенные протоколы; файл аккаунтов не передавать. Для остановки и удаления только этого проекта и его тома: `infra/load32/stand.sh down "$LOAD_STATE"`.

6 декабря 2026 года: [пик](../../artifacts/load-3.2-20261206.json) и [отдельный лимит](../../artifacts/load-3.2-rate-20261206.json). При первом допуске закрытая сеть не опубликовала порты; исправлен изолированный вход через loopback. У оболочки первого полного запуска код выхода 2 после записи результата: во время её выполнения изменился файл скрипта. Данные не переснимались: итог повторно вычислен независимым вызовом `assess` по неизменённому файлу, совпадение ID работающего образа и ресурсов проверено до удаления стенда.
