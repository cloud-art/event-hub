# Пример: TMPDIR=/tmp sh .../repeat.sh 10 paid-last-seat.php; сеть eh-regmod-k7p2-net с PostgreSQL (eh-regmod-k7p2-pg) и экспортом (alias export) создавались на время проверки.
#!/bin/sh
# repeat.sh <N> <тест> [переменные KEY=VAL ...]: N прогонов теста, каждый на новой пустой БД; итог по кодам выхода.
n=$1 test=$2; shift 2
envs=""; for kv in "$@"; do envs="$envs -e $kv"; done
pass=0
for i in $(seq 1 "$n"); do
  db="r_$(echo "$test" | tr -c 'a-z0-9' '_')_$i"
  docker exec eh-regmod-k7p2-pg psql -q -U t -d t -c "CREATE DATABASE $db" >/dev/null
  start=$(date +%s.%N)
  docker run --rm --network eh-regmod-k7p2-net -v /home/kirart/Projects/event-hub/apps/api:/app:ro \
    --tmpfs /app/var -w /app -e DB_DSN="pgsql:host=eh-regmod-k7p2-pg;dbname=$db" -e DB_USER=t -e DB_PASSWORD=t $envs \
    --entrypoint php eventhub-local-api:20ffc2e -d zend.assertions=1 -d assert.exception=1 "tests/$test" > /tmp/claude-1000/s/529875028931/scratchpad/rep-$test-$i.log 2>&1
  code=$?
  end=$(date +%s.%N)
  docker exec eh-regmod-k7p2-pg psql -q -U t -d t -c "DROP DATABASE $db WITH (FORCE)" >/dev/null
  [ $code = 0 ] && pass=$((pass+1))
  printf '%s прогон %d: код %d, %.1f с, %s\n' "$test" "$i" "$code" "$(echo "$end - $start" | bc)" "$(tail -1 /tmp/claude-1000/s/529875028931/scratchpad/rep-$test-$i.log | cut -c1-120)"
done
echo "$test: $pass из $n прогонов прошли"
