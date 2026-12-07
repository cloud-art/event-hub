#!/bin/sh
# Сверка SQL-текста платёжного модуля: файлы по git show <ревизия>: против рабочего дерева. Запуск из корня репозитория:
# sh openspec/changes/archive/2026-12-07-refactor-api-payments-module/sql/compare.sh > openspec/changes/archive/2026-12-07-refactor-api-payments-module/sql/result.txt
# Две базы: 20ffc2e — состояние до всего рефакторинга API; HEAD — после registration-change, до этого change.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
src='CheckoutState GatewayWebhook GroupPayment HistoricalPaymentReview HoldWithdrawalController PaidHold PaymentNotifications
PaymentReconciliation PaymentRefunds PaymentUuid PaidCheckoutHandler RegistrationController RegistrationMail GatewayConfig
PaymentNotificationsCommand PaymentReconciliationCommand PaymentRefundsCommand PaymentReviewCommand HistoricalPaymentReviewCommand'
bin='payment-notifications payment-reconciliation payment-refunds payment-review historical-payment-review'
moved='bin/payment-review.php=src/Registration/PaymentReviewCommand.php
bin/historical-payment-review.php=src/Registration/HistoricalPaymentReviewCommand.php
bin/payment-notifications.php=src/Registration/PaymentNotificationsCommand.php
bin/payment-reconciliation.php=src/Registration/PaymentReconciliationCommand.php
bin/payment-refunds.php=src/Registration/PaymentRefundsCommand.php'
status=0
for base in 20ffc2e HEAD; do
    work=$(mktemp -d "${TMPDIR:-/tmp}/ehpay-sql-XXXXXX")
    list=
    for c in $src; do list="$list apps/api/src/Registration/$c.php"; done
    for b in $bin; do list="$list apps/api/bin/$b.php"; done
    for f in $list; do
        rel=${f#apps/api/}
        mkdir -p "$work/before/$(dirname "$rel")" "$work/after/$(dirname "$rel")"
        git show "$base:$f" > "$work/before/$rel" 2>/dev/null || rm -f "$work/before/$rel"
        [ ! -f "$f" ] || cp "$f" "$work/after/$rel"
    done
    echo "=== База $base ($(git rev-parse "$base")) против рабочего дерева"
    # shellcheck disable=SC2086
    docker run --rm -v "$work":/w:ro -v "$here/sql-fragments.php":/sql-fragments.php:ro --entrypoint php "${PHP_IMAGE:-php:8.5-cli-alpine}" \
        /sql-fragments.php /w/before /w/after $moved || status=1
    echo "Денежные и сетевые литералы (число вхождений во всех файлах до → после):"
    for lit in "'Idempotency-Key'" "'timeout' => 3" "'connect_timeout' => 2" "'allow_redirects' => false" "'http_errors' => false" \
        "interval '15 minutes'" "interval '24 hours'" "interval '30 minutes'" "interval '1 minute'" "'/v1/payments'" "'/v1/refunds'" \
        "hash_hmac('sha256'" "hash_equals(" "'-infinity'" "'eventhub-shop'" "'http://gateway:8080'"; do
        b=$(cat "$work"/before/src/Registration/*.php "$work"/before/bin/*.php 2>/dev/null | grep -oF "$lit" | wc -l)
        a=$(cat "$work"/after/src/Registration/*.php "$work"/after/bin/*.php | grep -oF "$lit" | wc -l)
        case $lit in
            "'eventhub-shop'"|"'http://gateway:8080'") note=' (значение по умолчанию сведено в GatewayConfig: одно место вместо дублей в скриптах)' ;;
            *) note=$([ "$b" = "$a" ] || echo ' РАЗЛИЧАЕТСЯ') ;;
        esac
        printf '  %s: %s → %s%s\n' "$lit" "$b" "$a" "$note"
    done
    rm -rf "$work"
    echo
done
echo "Платёжные классы без изменений относительно HEAD (байт в байт):"
for c in GroupPayment PaidHold PaymentNotifications PaymentReconciliation HistoricalPaymentReview PaymentUuid; do
    if git diff --quiet HEAD -- "apps/api/src/Registration/$c.php"; then echo "  $c.php: без изменений"; else echo "  $c.php: ИЗМЕНЁН"; status=1; fi
done
exit $status
