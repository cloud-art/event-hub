<?php

use App\Content\EventProjection;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужна тестовая база и assertions.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'rescheduled_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $worker = new PaymentNotifications($db);
    // Смещения оплаты и отказа в секундах относительно перенесённого старта.
    foreach ([
        [-1, null, 'confirmed'],
        [0, null, 'confirmed'],
        [1, null, 'refund_after_start'],
        [1, 2, 'refund_after_start'],
        [0, 1, 'confirmed'],
        [0, -1, 'refund_after_withdrawal'],
        [0, 0, 'withdrawal_time_conflict'],
    ] as $case => [$offset, $withdrawalOffset, $expected]) {
        $id = 'boundary-'.$case;
        $event = ['id' => $id,'published' => true,'format' => 'onsite','price' => '2.00','hallCapacity' => 1,
            'registrationOpensAt' => '2000-01-01T12:00:00+00:00','startsAt' => '2100-01-01T12:00:00+00:00'];
        $projection->import([$event]);
        $holds = new PaidHold($db);
        $hold = $holds->reserve($id, '1', 'order', [['name' => 'Участник','email' => 'person@example.invalid','mode' => 'hall']]);
        assert($holds->beginPayment($id, $hold));
        $start = new DateTimeImmutable('+10 minutes');
        $event['startsAt'] = $start->format(DATE_ATOM);
        $projection->import([$event]);
        if ($withdrawalOffset !== null) {
            $db->prepare("UPDATE paid_hold_requests SET withdrawal_requested_at=?,withdrawal_event_start=?,
                accepted_paid_outcome='keep_paid_group' WHERE hold_id=?")
                ->execute([$start->modify("$withdrawalOffset seconds")->format(DATE_ATOM), $event['startsAt'], $hold]);
        }
        $payment = $db->query('SELECT gen_random_uuid()')->fetchColumn();
        $payload = json_encode(['event' => 'payment.succeeded','object' => [
            'id' => $payment,'metadata' => ['order_id' => $hold],
            'status' => 'succeeded','paid' => true,'amount' => ['value' => '2.00','currency' => 'RUB'],
            'captured_at' => $start->modify("$offset seconds")->format(DATE_ATOM),
        ]], JSON_THROW_ON_ERROR);
        foreach ([$expected, $expected === 'withdrawal_time_conflict' ? $expected : 'already_processed'] as $outcome) {
            $insert = $db->prepare('INSERT INTO gateway_notifications(event_id,payload) VALUES(gen_random_uuid(),?) RETURNING event_id');
            $insert->execute([$payload]);
            $notification = $insert->fetchColumn();
            assert($worker->processNext());
            $read = $db->prepare('SELECT outcome FROM gateway_notifications WHERE event_id=?');
            $read->execute([$notification]);
            assert($read->fetchColumn() === $outcome);
        }
        $count = $db->prepare('SELECT count(*) FROM registrations WHERE group_id=? AND cancelled_at IS NULL');
        $count->execute([$hold]);
        assert($count->fetchColumn() === ($expected === 'confirmed' ? 1 : 0));
        $refunds = $db->prepare('SELECT count(*) FROM payment_refunds WHERE payment_id=?');
        $refunds->execute([$payment]);
        assert($refunds->fetchColumn() === (in_array($expected, ['refund_after_start', 'refund_after_withdrawal'], true) ? 1 : 0));
        if ($expected === 'refund_after_start') {
            if ($withdrawalOffset === null) {
                $db->beginTransaction();
                $db->prepare("UPDATE paid_hold_requests SET withdrawal_requested_at=?,withdrawal_event_start=?,
                    accepted_paid_outcome='keep_paid_group' WHERE hold_id=?")
                    ->execute([$start->modify('+2 seconds')->format(DATE_ATOM),$event['startsAt'],$hold]);
                assert($worker->applyCapturedWithdrawal($hold) === 'already_paid');
                $db->commit();
            }
            $sum = $db->prepare("SELECT sum((request_body::json#>>'{amount,value}')::numeric) FROM payment_refunds WHERE payment_id=?");
            $sum->execute([$payment]);
            assert($sum->fetchColumn() === '2.00');
            $seats = $db->prepare('SELECT count(*) FROM seat_allocations WHERE allocation_key=?');
            $seats->execute([$hold]);
            assert($seats->fetchColumn() === 0);
        }
    }
    echo "Границы перенесённой брони и повтор уведомления проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
