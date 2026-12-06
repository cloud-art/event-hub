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
    foreach ([-1 => 'confirmed', 0 => 'confirmed', 1 => 'refund_after_start'] as $offset => $expected) {
        $id = 'boundary-'.($offset + 1);
        $event = ['id' => $id,'published' => true,'format' => 'onsite','price' => '2.00','hallCapacity' => 1,
            'registrationOpensAt' => '2000-01-01T12:00:00+00:00','startsAt' => '2100-01-01T12:00:00+00:00'];
        $projection->import([$event]);
        $holds = new PaidHold($db);
        $hold = $holds->reserve($id, '1', 'order', [['name' => 'Участник','email' => 'person@example.invalid','mode' => 'hall']]);
        assert($holds->beginPayment($id, $hold));
        $start = new DateTimeImmutable('+10 minutes');
        $event['startsAt'] = $start->format(DATE_ATOM);
        $projection->import([$event]);
        $payload = json_encode(['event' => 'payment.succeeded','object' => [
            'id' => $db->query('SELECT gen_random_uuid()')->fetchColumn(),'metadata' => ['order_id' => $hold],
            'status' => 'succeeded','paid' => true,'amount' => ['value' => '2.00','currency' => 'RUB'],
            'captured_at' => $start->modify("$offset seconds")->format(DATE_ATOM),
        ]], JSON_THROW_ON_ERROR);
        foreach ([$expected, 'already_processed'] as $outcome) {
            $insert = $db->prepare('INSERT INTO gateway_notifications(event_id,payload) VALUES(gen_random_uuid(),?) RETURNING event_id');
            $insert->execute([$payload]);
            $notification = $insert->fetchColumn();
            assert($worker->processNext());
            $read = $db->prepare('SELECT outcome FROM gateway_notifications WHERE event_id=?');
            $read->execute([$notification]);
            assert($read->fetchColumn() === $outcome);
        }
        $count = $db->prepare('SELECT count(*) FROM registrations WHERE group_id=?');
        $count->execute([$hold]);
        assert($count->fetchColumn() === ($expected === 'confirmed' ? 1 : 0));
    }
    echo "Границы перенесённой брони и повтор уведомления проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
