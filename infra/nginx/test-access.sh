#!/bin/sh
set -eu
nginx=${NGINX_BIN:-nginx}
config=$(cd "$(dirname "$0")" && pwd)/access.conf
state=$(mktemp -d)
pid=
fpm_pid=
cleanup() {
    if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || :; wait "$pid" || :; fi
    if [ -n "$fpm_pid" ]; then kill "$fpm_pid" 2>/dev/null || :; wait "$fpm_pid" || :; fi
    rm -rf "$state"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
handler='return 204;'
if [ -n "${FPM_BIN:-}" ]; then
    pool=$(cd "$(dirname "$0")/../../apps/api/config" && pwd)/fpm-access.conf
    cat > "$state/fpm.conf" <<EOF
[global]
error_log = $state/fpm-error.log
[www]
user = nobody
listen = $state/fpm.sock
pm = static
pm.max_children = 1
access.log = $state/fpm-access.log
include = $pool
EOF
    printf '%s\n' '<?php http_response_code(204);' > "$state/test.php"
    "$FPM_BIN" -n -t -y "$state/fpm.conf"
    "$FPM_BIN" -n -F -y "$state/fpm.conf" &
    fpm_pid=$!
    for i in 1 2 3 4 5 6 7 8 9 10; do
        [ ! -S "$state/fpm.sock" ] || break
        sleep 0.1
    done
    handler="location / { fastcgi_pass unix:$state/fpm.sock;
        fastcgi_param SCRIPT_FILENAME $state/test.php;
        fastcgi_param REQUEST_METHOD \$request_method;
        fastcgi_param REQUEST_URI \$request_uri;
        fastcgi_param QUERY_STRING \$query_string;
        fastcgi_param EVENTHUB_LOG_TARGET \$eventhub_log_target; }"
fi
cat > "$state/nginx.conf" <<EOF
daemon off;
master_process off;
pid $state/nginx.pid;
error_log stderr;
events {}
http {
    include "$config";
    access_log $state/access.log eventhub;
    client_body_temp_path $state/body;
    proxy_temp_path $state/proxy;
    fastcgi_temp_path $state/fcgi;
    uwsgi_temp_path $state/uwsgi;
    scgi_temp_path $state/scgi;
    server { listen unix:$state/http.sock; $handler }
}
EOF
"$nginx" -p "$state" -c nginx.conf -e stderr -t
"$nginx" -p "$state" -c nginx.conf -e stderr &
pid=$!
base=/api/v1/organizer/events/test
marker=organizer-log-probe
request() {
    curl --silent --show-error --fail --max-time 3 --unix-socket "$state/http.sock" \
        -X "$1" -e "http://localhost$base/participants?q=$marker" "http://localhost$2"
}
for i in 1 2 3 4 5 6 7 8 9 10; do
    [ ! -S "$state/http.sock" ] || break
    sleep 0.1
done
request GET "$base/participants?includeCancelled=1&q=$marker"
request POST "$base/exports?q=$marker"
request GET '/control?page=2'
if grep -Fq "$marker" "$state/access.log"; then
    echo 'Маркер попал в журнал доступа' >&2
    exit 1
fi
grep -Fq "\"GET $base/participants HTTP/1.1\" 204" "$state/access.log"
grep -Fq "\"POST $base/exports HTTP/1.1\" 204" "$state/access.log"
grep -Fq '"GET /control?page=2 HTTP/1.1" 204' "$state/access.log"
if [ -n "$fpm_pid" ]; then
    if grep -Fq "$marker" "$state/fpm-access.log"; then exit 1; fi
    grep -Fq "\"GET $base/participants\" 204" "$state/fpm-access.log"
    grep -Fq "\"POST $base/exports\" 204" "$state/fpm-access.log"
    grep -Fq '"GET /control?page=2" 204' "$state/fpm-access.log"
fi
echo 'Маркер отсутствует; методы, пути и статусы сохранены.'
