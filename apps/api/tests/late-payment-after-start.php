<?php

use App\Content\EventProjection;
use App\Registration\FreeRegistration;
use App\Registration\GroupPayment;
use App\Registration\PaidHold;
use App\Registration\PaymentReconciliation;
use App\Seats\SeatInventory;
use GuzzleHttp\Client;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная пустая база, шлюз с дублями, обработчики и assertions.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$projection = new EventProjection($db);
assert($db->query('SELECT count(*) FROM events')->fetchColumn() === 0);
$gateway = new Client(['base_uri' => getenv('GATEWAY_URL'),'timeout' => 3,'auth' => ['eventhub-shop',getenv('GATEWAY_SECRET')]]);
$get = fn ($path) => json_decode((string)$gateway->get($path)->getBody(), true, flags:JSON_THROW_ON_ERROR);
$owner = $db->query("INSERT INTO accounts(email,password_hash,verified_at)
    VALUES ('payer@example.invalid','unused',now()) RETURNING id")->fetchColumn();
$token = bin2hex(random_bytes(32));
$db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
    VALUES (?,'token',?,now()+interval '1 hour',?)")->execute([$owner,hash('sha256', $token),bin2hex(random_bytes(32))]);
$api = new Client(['base_uri' => 'http://api:8080','timeout' => 3,'headers' => ['Authorization' => "Bearer $token"]]);
$cabinet = fn ($id) => json_decode((string)$api->get("/api/v1/me/events/$id")->getBody(), true, flags:JSON_THROW_ON_ERROR);
foreach (['before' => -1,'equal' => 0,'after' => 1,'occupied' => 1] as $id => $offset) {
    if (($argv[2] ?? '') === 'equal' && $id !== 'equal') {
        continue;
    }
    $event = ['id' => $id,'published' => true,'format' => 'onsite','price' => '2.50','hallCapacity' => 2,
        'registrationOpensAt' => '2000-01-01T00:00:00+00:00','startsAt' => '2100-01-01T00:00:00+00:00'];
    $projection->import([$event]);
    $hold = (new PaidHold($db))->reserve($id, (string)$owner, 'order', [
        ['name' => 'Первый','email' => 'first@example.invalid','mode' => 'hall'],
        ['name' => 'Второй','email' => 'second@example.invalid','mode' => 'hall'],
    ]);
    $payment = (new GroupPayment($db, $gateway))->create($id, $hold);
    $db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',
        expires_at=expires_at-interval '20 minutes' WHERE hold_id=?")->execute([$hold]);
    $db->prepare("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes' WHERE allocation_key=?")->execute([$hold]);
    if ($id === 'occupied') {
        // Начальное состояние из аудита: истёкшее выделение утрачено, другая группа уже подтверждена.
        $db->prepare('DELETE FROM seat_allocations WHERE allocation_key=?')->execute([$hold]);
        $event['price'] = '0';
        $projection->import([$event]);
        $winner = (new FreeRegistration($db))->register($id, 'other', 'winner', [['name' => 'Коллега','email' => 'winner@example.invalid','mode' => 'hall']]);
    }
    $restart = $id === 'equal' && ($argv[1] ?? '') === 'restart';
    if ($restart) {
        $gateway->put('/_admin/chaos', ['json' => ['timeout_rate' => 1,'timeout_commit_rate' => 1,'hang_seconds' => 12]]);
        $db->prepare('UPDATE paid_payment_attempts SET reconcile_after=now() WHERE hold_id=?')->execute([$hold]);
        $reconciliation = new PaymentReconciliation($db, $gateway);
        $begin = hrtime(true);
        assert($reconciliation->processNext() && !$reconciliation->processNext());
        assert(hrtime(true) - $begin >= 2_900_000_000);
        assert((new SeatInventory($db))->availability($id)['remaining'] === 0);
        assert(array_column($cabinet($id)['payments'], 'status', 'groupId') === [$hold => 'checking']);
        assert(!$db->query('SELECT count(*) FROM payment_refunds')->fetchColumn());
        echo "Таймаут сверки: оба места удержаны, возврата нет.\n";
    }
    $paid = json_decode((string)$gateway->post("/v1/test/payments/$payment/succeed")->getBody(), true, flags:JSON_THROW_ON_ERROR);
    // У шлюза нет подмены часов: выставляем старт тестового события относительно настоящего captured_at.
    $start = (new DateTimeImmutable($paid['captured_at']))->modify(sprintf('%+d seconds', -$offset));
    $event['startsAt'] = $start->format('Y-m-d\TH:i:s.uP');
    $projection->import([$event]);
    $read = $db->prepare("SELECT outcome FROM gateway_notifications WHERE payload->'object'->>'id'=?");
    $refund = $db->prepare('SELECT refund_id FROM payment_refunds WHERE payment_id=?');
    $deadline = microtime(true) + ($restart ? 105 : 45);
    $checkpoint = false;
    do {
        usleep(200000);
        $read->execute([$payment]);
        $outcomes = $read->fetchAll(PDO::FETCH_COLUMN);
        $refund->execute([$payment]);
        $refunds = $refund->fetchAll(PDO::FETCH_COLUMN);
        if ($restart && !$checkpoint && $refunds === [null]) {
            $external = array_filter($get('/_admin/state')['refunds'], fn ($r) => $r['payment_id'] === $payment);
            if ($external) {
                assert(count($external) === 1 && reset($external)['amount'] === 500);
                // Дождаться клиентского таймаута (3 с), пока шлюз удерживает ответ (12 с).
                sleep(4);
                $refund->execute([$payment]);
                assert($refund->fetchAll(PDO::FETCH_COLUMN) === [null]);
                assert(array_column($cabinet($id)['payments'], 'status', 'groupId') === [$hold => 'refunding']);
                $gateway->put('/_admin/chaos', ['json' => ['timeout_rate' => 0]]);
                echo "RESTART_REFUNDS\n";
                flush();
                $checkpoint = true;
            }
        }
        $copies = array_values(array_filter($get('/_admin/deliveries'), fn ($d) => $d['object_id'] === $payment && $d['status'] === 204));
    } while ((count($copies) < 2 || empty($outcomes[0]) || ($offset >= 0 && empty($refunds[0]))) && microtime(true) < $deadline);
    assert(!$restart || $checkpoint);
    $labels = array_column($copies, 'copy');
    sort($labels);
    assert($labels === ['duplicate','original'] && count(array_unique(array_column($copies, 'event_id'))) === 1);
    assert($outcomes === [$offset < 0 ? 'recovered' : 'refund_after_start']);
    $timing = $db->prepare("SELECT (received_at > ?::timestamptz AND
        (payload->'object'->>'captured_at')::timestamptz = ?::timestamptz)::int FROM gateway_notifications
        WHERE payload->'object'->>'id'=?");
    $timing->execute([$event['startsAt'],$paid['captured_at'],$payment]);
    assert($timing->fetchColumn() === 1);
    $state = $get('/_admin/state');
    $actual = array_filter($state['refunds'], fn ($r) => $r['payment_id'] === $payment);
    $registrations = $db->prepare('SELECT count(*) FROM registration_groups WHERE paid_hold_id=?');
    $registrations->execute([$hold]);
    assert($registrations->fetchColumn() === ($offset < 0 ? 1 : 0));
    $detail = $cabinet($id);
    $status = $offset < 0 ? 'confirmed' : 'refunded';
    assert(array_column($detail['payments'], 'status', 'groupId') === [$hold => $status] && empty($detail['holds']));
    assert(count($detail['registrations']) === ($offset < 0 ? 2 : 0));
    $seats = $db->prepare('SELECT participant,expires_at FROM seat_allocations WHERE allocation_key=? ORDER BY participant');
    $seats->execute([$hold]);
    assert($seats->fetchAll(PDO::FETCH_KEY_PAIR) === ($offset < 0 ? ['first@example.invalid' => null,'second@example.invalid' => null] : []));
    if ($offset >= 0) {
        assert(count($actual) === 1 && $refunds === array_keys($actual));
        assert(reset($actual)['amount'] === 500 && $state['payments'][$payment]['refunded'] === 500);
    } else {
        assert(!$refunds && !$actual && $state['payments'][$payment]['refunded'] === 0);
    }
    if ($id === 'occupied') {
        $seat = $db->prepare('SELECT s.participant FROM seat_allocations s JOIN registrations r
            ON r.group_id::text=s.allocation_key AND r.email=s.participant WHERE s.event_id=? AND r.group_id=?
            AND s.expires_at IS NULL AND r.cancelled_at IS NULL');
        $seat->execute([$id,$winner]);
        assert($seat->fetchAll(PDO::FETCH_COLUMN) === ['winner@example.invalid']);
    }
    printf(
        "%s: %+d с, %s, HTTP 204 x 2, возвратов: %d, копеек: %d, кабинет: %s\n",
        $id,
        $offset,
        $outcomes[0],
        count($actual),
        $state['payments'][$payment]['refunded'],
        $status
    );
}
