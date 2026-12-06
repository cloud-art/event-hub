<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\PaidHold;
use App\Seats\SeatInventory;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'paid_hold_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $batch = EventBatch::parse(file_get_contents('http://export:8090/events'));
    $id = 'print-studio';
    $batch[$id] = array_replace($batch[$id], ['format' => 'onsite', 'hallCapacity' => 1, 'price' => '250.50',
        'registrationOpensAt' => '2000-01-01T12:00:00+03:00', 'startsAt' => '2100-01-01T12:00:00+03:00']);
    $projection->import($batch);
    $service = new PaidHold($db);
    $rows = array_map(fn ($n) => ['name' => "Участник $n", 'email' => "U$n@example.invalid", 'mode' => 'hall'], [1,2]);
    $reject = function ($key, $rows, $reason) use ($service, $id) {
        try {
            $service->reserve($id, 'owner', $key, $rows);
            throw new RuntimeException('Ожидался отказ.');
        } catch (DomainException $error) {
            assert($error->getMessage() === $reason);
        }
    };
    $reject('short', $rows, 'insufficient');
    assert($db->query('SELECT count(*) FROM seat_allocations')->fetchColumn() === 0);
    assert($db->query('SELECT count(hold_id) FROM paid_hold_requests')->fetchColumn() === 0);
    $batch[$id]['hallCapacity'] = 2;
    $projection->import($batch);
    $reject('short', $rows, 'insufficient');
    $db->exec("ALTER TABLE paid_hold_requests ADD CONSTRAINT fail_hold CHECK (hold_id IS NULL) NOT VALID");
    try {
        $service->reserve($id, 'owner', 'fits', $rows);
        throw new RuntimeException('Ожидалась ошибка сохранения брони.');
    } catch (PDOException $error) {
        assert($error->getCode() === '23514');
        assert($db->query('SELECT count(*) FROM seat_allocations')->fetchColumn() === 0);
    }
    $db->exec('ALTER TABLE paid_hold_requests DROP CONSTRAINT fail_hold');
    $hold = $service->reserve($id, 'owner', 'fits', $rows);
    $expiry = $db->query('SELECT expires_at FROM paid_hold_requests WHERE hold_id IS NOT NULL')->fetchColumn();
    $batch[$id]['price'] = '700';
    $batch[$id]['startsAt'] = '2100-01-02T12:00:00+03:00';
    $projection->import($batch);
    assert($service->reserve($id, 'owner', 'fits', $rows) === $hold);
    assert($db->query('SELECT expires_at FROM paid_hold_requests WHERE hold_id IS NOT NULL')->fetchColumn() === $expiry);
    $reject('fits', [$rows[0]], 'key_conflict');
    $saved = $db->query("SELECT unit_price, participants, expires_at - reserved_at = interval '15 minutes' AS duration
        FROM paid_hold_requests WHERE hold_id IS NOT NULL")->fetch();
    assert($saved['unit_price'] === '250.50' && $saved['duration']);
    assert(count(json_decode($saved['participants'], true)) === 2);
    assert($db->query('SELECT count(*) FROM seat_allocations a JOIN paid_hold_requests h
        ON a.allocation_key=h.hold_id::text AND a.expires_at=h.expires_at AND a.booker_id=h.booker_id')->fetchColumn() === 2);
    assert((new SeatInventory($db))->availability($id)['remaining'] === 0);
    assert($db->query('SELECT count(*) FROM registrations')->fetchColumn() === 0);
    assert($db->query('SELECT count(*) FROM registration_confirmations')->fetchColumn() === 0);
    $open = $db->prepare("SELECT paid_hold_open(true, '{\"price\":\"1\",\"startsAt\":\"2100-01-01T19:00:00Z\",\"registrationOpensAt\":\"2000-01-01T00:00:00Z\"}', ?)");
    foreach (['2100-01-01T18:44:59.999999Z' => true, '2100-01-01T18:45:00Z' => false] as $at => $allowed) {
        $open->execute([$at]);
        assert($open->fetchColumn() === $allowed);
    }
    // В изолированной схеме сдвигаем бронь и её места в прошлое вместо ожидания 15 минут.
    $db->exec("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '16 minutes',
        expires_at=expires_at-interval '16 minutes' WHERE hold_id IS NOT NULL");
    $db->exec("UPDATE seat_allocations SET expires_at=expires_at-interval '16 minutes'");
    assert($service->reserve($id, 'owner', 'fits', $rows) === $hold);
    assert((new SeatInventory($db))->availability($id)['remaining'] === 2);
    $pending = $service->reserve($id, 'owner', 'fresh', [$rows[0]]);
    $ordinary = $service->reserve($id, 'owner', 'ordinary', [$rows[1]]);
    assert($pending !== $hold && $ordinary !== $pending);
    assert($service->beginPayment($id, $pending));
    $service->authorizeSend($id, $pending);
    assert(!$service->beginPayment($id, $pending));
    $inventory = new SeatInventory($db);
    assert(!$inventory->release($id, $pending, $rows[0]['email']));
    assert(!$inventory->confirm($id, $pending, $rows[0]['email']));
    $db->exec("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '2 days',
        expires_at=expires_at-interval '2 days' WHERE hold_id IS NOT NULL");
    $db->exec("UPDATE seat_allocations SET expires_at=expires_at-interval '2 days'");
    $deadline = $db->prepare('SELECT expires_at FROM paid_hold_requests WHERE hold_id=?');
    $deadline->execute([$pending]);
    $originalDeadline = $deadline->fetchColumn();
    assert(!$service->beginPayment($id, $pending));
    assert($inventory->availability($id)['remaining'] === 1);
    assert(!$service->beginPayment($id, $ordinary));
    $reject('no-room', $rows, 'insufficient');
    $reject('still-taken', [$rows[0]], 'duplicate');
    $service->reserve($id, 'another', 'take-free', [$rows[1]]);
    assert($inventory->availability($id)['remaining'] === 0);
    $deadline->execute([$pending]);
    assert($deadline->fetchColumn() === $originalDeadline);
    $service->recordDefinitiveNonPayment($id, $pending);
    $service->recordDefinitiveNonPayment($id, $pending);
    assert($inventory->availability($id)['remaining'] === 1);
    assert(!$service->beginPayment($id, $pending));
    $service->reserve($id, 'another', 'after-reconciliation', [$rows[0]]);
    assert($inventory->availability($id)['remaining'] === 0);
    $moved = array_replace($batch[$id], ['id' => 'rescheduled']);
    $projection->import([$moved]);
    $ordinary = $service->reserve('rescheduled', 'owner', 'ordinary', [$rows[0]]);
    $pending = $service->reserve('rescheduled', 'owner', 'pending', [$rows[1]]);
    assert($service->beginPayment('rescheduled', $pending));
    $service->authorizeSend('rescheduled', $pending);
    $moved['startsAt'] = date(DATE_ATOM, time() - 1);
    $projection->import([$moved]);
    $projection->migrate();
    assert($inventory->availability('rescheduled')['remaining'] === 1);
    $moved['startsAt'] = $batch[$id]['startsAt'];
    $projection->import([$moved]);
    assert(!$service->beginPayment('rescheduled', $ordinary) && $inventory->availability('rescheduled')['remaining'] === 1);
    $service->recordDefinitiveNonPayment('rescheduled', $pending);
    assert($inventory->availability('rescheduled')['remaining'] === 2);
    echo "Проверены срок брони, перенос начала и защита места при неизвестном результате оплаты.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
