#!/usr/bin/env bash
set -euo pipefail
project=${LOGIN_PROJECT:-}
[[ $project =~ ^reviewroles-[0-9a-f]{24}$ ]] || { echo 'Нужен изолированный учебный проект.' >&2; exit 2; }
[[ $# = 2 && ( $1 = create || $1 = verify ) && $2 =~ ^[0-9a-f]{24}$ ]] || exit 2
root=$(pwd -P)
catalog=$project-bx-catalog
[[ $(<.local-login/demo-staff) = "$project-bx" ]]
docker_cmd=(timeout 15 docker)
container() {
    local id dir
    id=$("${docker_cmd[@]}" ps -q --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.service=$2")
    [[ $id =~ ^[0-9a-f]+$ ]] || return 1
    dir=$("${docker_cmd[@]}" inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id")
    [[ $dir = "$3" ]] || return 1
    printf '%s' "$id"
}
for row in "cms:www:/www" "db:db:/var/lib/mysql" "postgres:postgres:/var/lib/postgresql/data"; do
    IFS=: read -r service volume dest <<<"$row"
    owner=$project-bx
    dir=$root/apps/bitrix
    if [[ $service = postgres ]]; then service=db; owner=$catalog; dir=$root; fi
    id=$(container "$owner" "$service" "$dir")
    expected=${owner}_${volume}
    [[ $("${docker_cmd[@]}" inspect -f "{{range .Mounts}}{{if eq .Destination \"$dest\"}}{{.Type}}:{{.Name}}{{end}}{{end}}" "$id") = "volume:$expected" ]]
    [[ $("${docker_cmd[@]}" volume inspect -f '{{.Driver}}:{{len .Options}}:{{index .Labels "com.docker.compose.project"}}' "$expected") = "local:0:$owner" ]]
done
args=()
for service in web api gateway mailpit smtp; do
    id=$(container "$catalog" "$service" "$root")
    [[ $service != smtp ]] || continue
    case $service in web) port=3000;; mailpit) port=8025;; *) port=8080;; esac
    endpoint=$("${docker_cmd[@]}" port "$id" "$port/tcp")
    [[ $endpoint =~ ^127\.0\.0\.1:([1-9][0-9]*)$ ]] || exit 1
    args+=(-e "${service^^}=http://localhost:${BASH_REMATCH[1]}")
done
for role in account organizer admin; do
    path="$root/.local-login/$role.json"
    [[ -f $path && $(realpath "$path") = "$path" && $(stat -c %a "$path") = 600 ]]
    args+=(--mount "type=bind,src=$path,dst=/run/$role.json,readonly")
done
state="$root/.local-login/route-$2"
if [[ $1 = create ]]; then
    (umask 077; mkdir "$state") # Повторное оформление с тем же ID запрещено.
else
    [[ -f $state/result.json && $(realpath "$state/result.json") = "$state/result.json" ]]
fi
mode=ro
if [[ $1 = create ]]; then
    mode=rw
    read -r free paid < "$root/.local-login/dev-meetings"
    args+=(-e "DEV_FREE_ID=$free" -e "DEV_PAID_ID=$paid")
fi
script=$(realpath "$(dirname "$0")/handoff-browser.cjs")
exec timeout 240 docker run --rm --pull=never --network host "${args[@]}" \
    --user "$(id -u):$(id -g)" -e HOME=/tmp \
    --mount "type=bind,src=$script,dst=/opt/route.cjs,readonly" \
    -v "$state:/state:$mode" --entrypoint node "$project-bx-wizard:latest" /opt/route.cjs "$1" "$2"
