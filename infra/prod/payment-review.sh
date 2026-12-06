#!/bin/sh
# Каждый запуск заново находит действующий контейнер после выпуска или отката.
set -eu
case "${1:-}" in
    list|notify) ;;
    *) echo 'Использование: payment-review.sh list|notify' >&2; exit 2 ;;
esac
project=${EVENTHUB_PROD_PROJECT:-eventhub-prod}
cid=$(docker ps -q --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=payment-refunds" \
    --filter 'label=com.docker.compose.oneoff=False')
case "$cid" in
    ''|*[!0-9a-f]*) echo 'Не найден единственный работающий обработчик возвратов.' >&2; exit 1 ;;
esac
exec docker exec --env PAYMENT_REVIEW_EMAIL "$cid" php bin/payment-review.php "$1"
