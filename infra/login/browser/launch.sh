#!/bin/sh
set -eu
export HOME=$(mktemp -d)
export XDG_CONFIG_HOME=$HOME/.config
db=$HOME/.pki/nssdb
mkdir -p "$db" "$HOME/.local/share/pki"
ln -s "$db" "$HOME/.local/share/pki/nssdb"
certutil -N -d "sql:$db" --empty-password
certutil -A -d "sql:$db" -n EventHub -t 'C,,' -i /run/local-ca.crt
if [ "${1:-}" = check ]; then exec node /opt/check.cjs; fi
exec chromium --no-sandbox --no-first-run --disable-dev-shm-usage https://web.eventhub.test/login
