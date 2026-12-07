#!/bin/sh
# Сверка SQL-текста: файлы модуля по git show HEAD: против рабочего дерева. Запуск из корня репозитория:
# sh openspec/changes/refactor-api-registration-module/sql/compare.sh > openspec/changes/refactor-api-registration-module/sql/result.txt
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/eh-regmod-sql-XXXXXX")
trap 'rm -rf "$work"' EXIT
# Модуль: Seats, Registration без платёжных классов (их SQL не трогался и сверяется отдельно), команды bin.
payments='CheckoutState|GatewayWebhook|GroupPayment|HistoricalPaymentReview|HoldWithdrawalController|PaidHold|PaymentNotifications|PaymentReconciliation|PaymentRefunds|PaymentUuid'
list=$( (git ls-tree -r --name-only HEAD apps/api/src/Seats apps/api/src/Registration; ls apps/api/src/Seats/*.php apps/api/src/Registration/*.php) |
    sort -u | grep -Ev "/($payments)\.php$")
list="$list apps/api/bin/confirmations.php apps/api/bin/registration-flags.php apps/api/bin/resolve-registration-owner.php"
for f in $list; do
    rel=${f#apps/api/}
    mkdir -p "$work/before/$(dirname "$rel")" "$work/after/$(dirname "$rel")"
    git show "HEAD:$f" > "$work/before/$rel" 2>/dev/null || rm -f "$work/before/$rel"
    [ ! -f "$f" ] || cp "$f" "$work/after/$rel"
done
echo "Ревизия до: $(git rev-parse HEAD) (git show HEAD:), после: рабочее дерево."
echo "Модуль:"
echo "$list" | tr ' ' '\n' | sed 's/^/  /'
docker run --rm -v "$work":/w:ro -v "$here/sql-fragments.php":/sql-fragments.php:ro --entrypoint php "${PHP_IMAGE:-eventhub-local-api:20ffc2e}" \
    /sql-fragments.php /w/before /w/after
echo
echo "Платёжные классы (внутренности не менялись): diff HEAD против рабочего дерева"
for c in $(echo "$payments" | tr '|' ' '); do
    if git diff --quiet HEAD -- "apps/api/src/Registration/$c.php"; then echo "  $c.php: без изменений"; else echo "  $c.php: ИЗМЕНЁН"; fi
done

echo
echo "Платная ветка: строки RegistrationController::create (HEAD) от проверки GATEWAY_* до ответа checkout"
echo "против тела PaidCheckoutHandler::handle (рабочее дерево) со сдвигом отступа на 8 пробелов"
git show HEAD:apps/api/src/Registration/RegistrationController.php | python3 -c '
import sys
old = sys.stdin.read().split("\n")
start = old.index("            if ($paid) {") + 1
end = start
while old[end] != "            }":
    end += 1
branch = [l[8:] if l else l for l in old[start:end]]
new = open("apps/api/src/Registration/PaidCheckoutHandler.php").read().split("\n")
body_start = new.index("    {", next(i for i, l in enumerate(new) if "public function handle(" in l)) + 1
body = new[body_start:body_start + len(branch)]
same = body == branch and new[body_start + len(branch)] == "    }"
print("  строк: %d; %s" % (len(branch), "совпадает дословно" if same else "РАЗЛИЧАЕТСЯ"))
sys.exit(0 if same else 1)
'
