#!/usr/bin/env bash
set -euo pipefail
umask 077
source_project=${1:?Нужен остановленный приёмочный проект CMS с установленным Битриксом}
[[ $# == 1 && $source_project =~ ^eh-paid-[a-z0-9-]+-bx$ ]] || exit 2
root=$(git rev-parse --show-toplevel)
cd "$root"
unset COMPOSE_PROFILES COMPOSE_FILE COMPOSE_ENV_FILES
[[ $(git -C product-test rev-parse --show-toplevel) == "$root/product-test" ]]
d=(timeout 15 docker)
check_source() {
    local key=$1 volume=${source_project}_$1 owner
    owner=$("${d[@]}" volume inspect -f '{{index .Labels "com.docker.compose.project"}}/{{index .Labels "com.docker.compose.volume"}}/{{.Driver}}/{{len .Options}}' "$volume")
    [[ $owner == "$source_project/$key/local/0" ]] || { echo "Не подтверждено происхождение $volume" >&2; return 1; }
    local running
    running=$("${d[@]}" ps -q --filter "volume=$volume")
    [[ -z $running ]] || { echo "Исходный том используется: $volume" >&2; return 1; }
}
check_source db
check_source www
scratch=$(mktemp -d /tmp/eh-paid-XXXXXXXXXXXX)
name=${scratch##*/}
project=${name,,}-bx
catalog=${name,,}-catalog
export PAID_COLD_CMS=1 ATTEMPT=1
# Compose требует эти параметры при чтении файла. На копии ничего не инициализируем.
export BX_DB_PASSWORD=$(openssl rand -hex 24)
export BX_ADMIN_PASSWORD=$(openssl rand -hex 24)
stand=(bash infra/paid-checkout/stand.sh)
started=0
cleanup() {
    local status=$?
    trap - EXIT
    if (( started )); then
        timeout 20 docker rm -f "$project-copy" >/dev/null 2>&1 || :
        timeout 90 "${stand[@]}" compose --profile '*' down -v -t 3 || status=1
        timeout 90 "${stand[@]}" cms-compose down -v -t 3 || status=1
        # Удаляем только теги, созданные сборкой случайного проекта, не базовые образы.
        local tags tag
        tags=$(timeout 15 docker image ls --format '{{.Repository}}:{{.Tag}}') || status=1
        while IFS= read -r tag; do
            case "$tag" in "$catalog"-*:latest|"$project"-*:latest)
                timeout 20 docker image rm "$tag" >/dev/null || status=1;;
            esac
        done <<< "$tags"
    fi
    cd /
    timeout 90 rm -rf -- "$scratch" || status=1
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Один снимок рабочих файлов, включая индексированные, неиндексированные изменения
# и новые исходники. Не копируем удалённые файлы, локальные установки и секреты.
snapshot() {
    local from=$1 to=$2 path
    timeout 90 git clone --quiet --local --no-hardlinks --no-checkout --no-recurse-submodules "$from" "$to"
    (cd "$from"
     git ls-files -z --cached --others --exclude-standard |
         while IFS= read -rd '' path; do
             case /$path in */.env|*/.env.local|*/.local/*|*/.local-login/*|*/.aws/*|*.pem|*.key) continue;; esac
             if [[ -f $path || -L $path ]]; then printf '%s\0' "$path"; fi
         done |
         tar --null --no-recursion -T - -cf -) | tar -xf - -C "$to"
}
snapshot "$root" "$scratch"
snapshot "$root/product-test" "$scratch/product-test"
cd "$scratch"
printf 'Копия %s, исходники %s, двойники %s\n' "$name" "$(git rev-parse HEAD)" "$(git -C product-test rev-parse HEAD)"
for prefix in "$project" "$catalog"; do
    for kind in volume network; do
        existing=$("${d[@]}" "$kind" ls -q --filter "label=com.docker.compose.project=$prefix")
        [[ -z $existing ]] || exit 1
    done
    existing=$("${d[@]}" ps -aq --filter "label=com.docker.compose.project=$prefix")
    [[ -z $existing ]] || exit 1
done
for key in db www; do
    if "${d[@]}" volume inspect "${project}_$key" >/dev/null 2>&1; then exit 1; fi
done
started=1
for key in db www; do
    check_source "$key"
    target=${project}_$key
    "${d[@]}" volume create --label "com.docker.compose.project=$project" --label "com.docker.compose.volume=$key" "$target" >/dev/null
    timeout 360 docker run --pull never --rm --name "$project-copy" --network none \
        --mount "type=volume,src=${source_project}_$key,dst=/source,readonly" \
        --mount "type=volume,src=$target,dst=/copy" --entrypoint sh mysql:8.0 -ec \
        'case "$1" in db) test -d /source/mysql;; www) test -s /source/bitrix/.settings.php;; esac; cp -a /source/. /copy/' sh "$key"
done
check_source db
check_source www
if [[ -z ${AUDIT_CMS_IMAGE:-} ]]; then timeout 420 "${stand[@]}" cms-compose build cms export; fi
timeout 150 "${stand[@]}" cms-compose up -d --no-build db cms export
timeout 90 "${stand[@]}" cms-compose exec -T cms php83 -d short_open_tag=On -r \
    'try { require "/www/local/modules/eventhub.content/seed.php"; } catch (Throwable $e) { fwrite(STDERR,$e->getMessage()."\n"); exit(1); }'
timeout 1200 "${stand[@]}" up
timeout 360 "${stand[@]}" journey
