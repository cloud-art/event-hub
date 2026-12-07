<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\GroupPayment;
use App\Registration\PaidHold;
use App\Registration\PaymentReconciliation;
use App\Seats\SeatInventory;
use GuzzleHttp\Client;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_RECONCILIATION_TEST') !== '1' || (int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная база, отдельный шлюз и включённые assertions.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'reconciliation_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
$gateway = new Client(['base_uri' => 'http://gateway:8080','auth' => ['eventhub-shop',getenv('GATEWAY_SECRET')],'timeout' => 4]);
$chaos = fn ($rate) => $gateway->put('/_admin/chaos', ['json' => ['timeout_rate' => $rate]]);
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $batch = EventBatch::parse(file_get_contents('http://export:8090/events'));
    $id = 'print-studio';
    $batch[$id] = array_replace($batch[$id], ['format' => 'onsite','price' => '2.50','hallCapacity' => 1,
        'registrationOpensAt' => '2000-01-01T12:00:00+03:00','startsAt' => '2100-01-01T12:00:00+03:00']);
    $projection->import($batch);
    $reserve = fn ($key) => (new PaidHold($db))->reserve($id, 'owner', $key, [['name' => 'Коллега','email' => 'person@example.invalid','mode' => 'hall']]);
    $hold = $reserve('first');
    $payments = new GroupPayment($db, $gateway);
    $count = fn () => count(json_decode((string)$gateway->get('/_admin/state')->getBody(), true, flags:JSON_THROW_ON_ERROR)['payments']);
    $before = $count();
    $chaos(1);
    try {
        $payments->create($id, $hold);
        throw new RuntimeException('Ожидался таймаут');
    } catch (DomainException $e) {
        assert($e->getMessage() === 'payment_result_unknown');
    }
    $worker = new PaymentReconciliation($db, $gateway);
    $due = fn () => $db->exec("UPDATE paid_payment_attempts SET reconcile_after=now()");
    $due();
    assert($worker->processNext());
    $payment = $db->query('SELECT gateway_payment_id FROM paid_payment_attempts')->fetchColumn();
    assert(is_string($payment));
    $expire = function ($hold) use ($db) {
        $db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes' WHERE hold_id=?")->execute([$hold]);
        $db->prepare("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes' WHERE allocation_key=?")->execute([$hold]);
    };
    $expire($hold);
    $remaining = fn () => (new SeatInventory($db))->availability($id)['remaining'];
    $due();
    assert($worker->processNext() && !$worker->processNext() && $remaining() === 0);
    $chaos(0);
    $due();
    assert($worker->processNext() && $remaining() === 0);
    $gateway->post("/v1/test/payments/$payment/cancel");
    $due();
    assert($worker->processNext() && $remaining() === 1 && !$worker->processNext());
    $second = $reserve('second');
    $payment = $payments->create($id, $second);
    $gateway->post("/v1/test/payments/$payment/succeed");
    $due();
    assert($worker->processNext() && !$worker->processNext() && $remaining() === 0);
    assert($db->query('SELECT count(*) FROM registrations')->fetchColumn() === 1);
    $batch[$id]['hallCapacity'] = 2;
    $projection->import($batch);
    $unknown = (new PaidHold($db))->reserve($id, 'owner', 'third', [['name' => 'Другой','email' => 'other@example.invalid','mode' => 'hall']]);
    assert((new PaidHold($db))->beginPayment($id, $unknown));
    (new PaidHold($db))->authorizeSend($id, $unknown);
    $db->prepare("UPDATE paid_hold_requests SET withdrawal_requested_at=now(),
        withdrawal_event_start=now()+interval '1 day' WHERE hold_id=?")->execute([$unknown]);
    $due();
    assert(!$worker->processNext() && $count() === $before + 2);
    try {
        $payments->create($id, $unknown);
        throw new RuntimeException('После отказа создан платёж');
    } catch (DomainException $e) {
        assert($e->getMessage() === 'payment_unavailable');
    }
    $expire($unknown);
    $due();
    assert(!$worker->processNext() && $remaining() === 0);
    assert($count() === $before + 2);
    $batch[$id]['hallCapacity'] = 3;
    $projection->import($batch);
    $refundHold = (new PaidHold($db))->reserve($id, 'owner', 'refund-after-withdrawal', [
        ['name' => 'Участник','email' => 'refund@example.invalid','mode' => 'hall']]);
    $payment = $payments->create($id, $refundHold);
    $db->prepare("UPDATE paid_hold_requests SET withdrawal_requested_at=now(),
        withdrawal_event_start=now()+interval '20 minutes' WHERE hold_id=?")->execute([$refundHold]);
    // У шлюза миллисекунды, у PostgreSQL микросекунды: оплата здесь должна быть строго позже отказа.
    usleep(10000);
    $gateway->post("/v1/test/payments/$payment/succeed");
    $due();
    $processed = $worker->processNext();
    $outcome = $db->prepare('SELECT reconcile_outcome FROM paid_payment_attempts WHERE hold_id=?');
    $outcome->execute([$refundHold]);
    $result = $outcome->fetchColumn();
    assert($processed && $result === 'refund_after_withdrawal' && $remaining() === 1, "Сверка отказа: результат=$result, остаток=".$remaining());
    $refunds = new \App\Registration\PaymentRefunds($db, $gateway, new \App\Registration\RegistrationMail());
    assert($refunds->processNext() && !$refunds->processNext());
    $refunded = $db->prepare('SELECT refund_id FROM payment_refunds WHERE payment_id=?');
    $refunded->execute([$payment]);
    assert(is_string($refunded->fetchColumn()));
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
