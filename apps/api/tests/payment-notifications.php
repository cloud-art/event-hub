<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Kernel;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'notifications_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    $secret = bin2hex(random_bytes(20));
    putenv("GATEWAY_SECRET=$secret");
    $projection = new EventProjection($db);
    $projection->migrate();
    $batch = EventBatch::parse(file_get_contents('http://export:8090/events'));
    $id = 'print-studio';
    $batch[$id] = array_replace($batch[$id], ['format' => 'onsite','price' => '2.50','hallCapacity' => 2,
        'registrationOpensAt' => '2000-01-01T12:00:00+03:00','startsAt' => '2100-01-01T12:00:00+03:00']);
    $projection->import($batch);
    $service = new PaidHold($db);
    $hold = $service->reserve($id, 'owner', 'order', array_map(fn ($n) =>
        ['name' => "Участник $n",'email' => "u$n@example.invalid",'mode' => 'hall'], [1,2]));
    assert($service->beginPayment($id, $hold));
    $uuid = fn () => $db->query('SELECT gen_random_uuid()')->fetchColumn();
    // Оплата точно на границе; обработка уже после истечения срока.
    $db->exec("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes', expires_at=expires_at-interval '20 minutes'");
    $db->exec("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes'");
    $captured = (new DateTimeImmutable($db->query('SELECT expires_at FROM paid_hold_requests')->fetchColumn()))->format('Y-m-d\TH:i:s.uP');
    $event = ['id' => $uuid(),'type' => 'notification','event' => 'payment.succeeded','object' => [
        'id' => $uuid(),'paid' => true,'status' => 'succeeded','metadata' => ['order_id' => $hold],
        'amount' => ['value' => '5.00','currency' => 'RUB'],'captured_at' => $captured,
    ]];
    $kernel = new Kernel('test', false);
    $send = function ($event, $bad = false) use ($kernel, $secret) {
        $raw = json_encode($event, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR);
        $start = microtime(true);
        $response = $kernel->handle(Request::create('/webhooks/gateway', 'POST', server:[
            'HTTP_X_GATEWAY_SIGNATURE' => 'sha256='.hash_hmac('sha256', $bad ? trim($raw).' ' : $raw, $secret),
            'HTTP_X_GATEWAY_EVENT_ID' => $event['id'], 'CONTENT_TYPE' => 'application/json',
        ], content:$raw));
        assert(microtime(true) - $start < 10);
        return $response->getStatusCode();
    };
    assert($send($event, true) === 403);
    assert($db->query('SELECT count(*) FROM gateway_notifications')->fetchColumn() === 0);
    assert($send($event) === 204 && $send($event) === 204);
    $wrong = $event;
    $wrong['object']['amount']['value'] = '4.99';
    assert($send($wrong) === 409);
    $wrong['id'] = $uuid();
    assert($send($wrong) === 204);
    assert($db->query('SELECT count(*) FROM registrations')->fetchColumn() === 0);
    $worker = new PaymentNotifications($db);
    assert($worker->processNext() && $worker->processNext() && !$worker->processNext());
    assert($db->query("SELECT count(*) FROM gateway_notifications WHERE outcome='payment_conflict'")->fetchColumn() === 1);
    assert($send($event) === 204 && !$worker->processNext());
    $event['id'] = $uuid();
    assert($send($event) === 204 && $worker->processNext());
    assert($db->query('SELECT count(*) FROM registration_groups')->fetchColumn() === 1);
    assert($db->query('SELECT count(*) FROM registration_confirmations')->fetchColumn() === 2);
    assert($db->query('SELECT count(*) FROM registrations')->fetchColumn() === 2);
    assert($db->query('SELECT count(*) FROM seat_allocations WHERE expires_at IS NULL')->fetchColumn() === 2);
    $batch[$id]['hallCapacity'] = 3;
    $projection->import($batch);
    $other = $service->reserve($id, 'owner', 'other', [['name' => 'Третий','email' => 'third@example.invalid','mode' => 'hall']]);
    assert($service->beginPayment($id, $other));
    $event['id'] = $uuid();
    $event['object']['metadata']['order_id'] = $other;
    $event['object']['amount']['value'] = '2.50';
    $event['object']['captured_at'] = $db->query("SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")->fetchColumn();
    assert($send($event) === 204 && $worker->processNext());
    assert($db->query("SELECT count(*) FROM gateway_notifications WHERE outcome='payment_conflict'")->fetchColumn() === 2);
    assert($db->query('SELECT count(*) FROM registration_groups')->fetchColumn() === 1);
    // Утерянное спорное место уже подтвердили другой группе. Не отменяем её и не возвращаем деньги автоматически.
    $db->prepare('DELETE FROM seat_allocations WHERE allocation_key=?')->execute([$other]);
    $winner = $service->reserve($id, 'another', 'winner', [['name' => 'Коллега','email' => 'winner@example.invalid','mode' => 'hall']]);
    assert($service->beginPayment($id, $winner));
    foreach ([$winner => 'confirmed',$other => 'seat_conflict'] as $order => $expected) {
        $event['id'] = $uuid();
        $event['object']['id'] = $uuid();
        $event['object']['metadata']['order_id'] = $order;
        $event['object']['captured_at'] = (new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP');
        assert($send($event) === 204 && $worker->processNext());
        $outcome = $db->prepare('SELECT outcome FROM gateway_notifications WHERE event_id=?');
        $outcome->execute([$event['id']]);
        assert($outcome->fetchColumn() === $expected);
    }
    assert($db->query('SELECT count(*) FROM payment_refunds')->fetchColumn() === 0);
    assert($db->query('SELECT count(*) FROM registrations WHERE cancelled_at IS NULL')->fetchColumn() === 3);
    foreach (['free', 'protected', 'insufficient', 'duplicate'] as $case) {
        $fixture = array_replace($batch[$id], ['id' => $case, 'hallCapacity' => 2]);
        $projection->import([$case => $fixture]);
        $late = $service->reserve($case, 'owner', 'order', array_map(fn ($n) =>
            ['name' => "Участник $n",'email' => "u$n@example.invalid",'mode' => 'hall'], [1,2]));
        assert($service->beginPayment($case, $late));
        $db->prepare("UPDATE paid_hold_requests SET reserved_at='2025-01-01 18:30+03', expires_at='2025-01-01 18:45+03' WHERE hold_id=?")->execute([$late]);
        $db->prepare("UPDATE seat_allocations SET expires_at='2025-01-01 18:45+03' WHERE allocation_key=?")->execute([$late]);
        if ($case !== 'protected') {
            $db->prepare('DELETE FROM seat_allocations WHERE allocation_key=?')->execute([$late]);
        }
        if (in_array($case, ['insufficient','duplicate'], true)) {
            $email = $case === 'duplicate' ? 'U2@example.invalid' : 'other@example.invalid';
            assert((new \App\Seats\SeatInventory($db))->allocate($case, 'another', [$email => 'hall'], false, 'other') === 'allocated');
            if ($case === 'duplicate') {
                $fixture['hallCapacity'] = 3;
            }
        }
        $fixture['published'] = false;
        $fixture['startsAt'] = '2025-01-01T19:00:00+03:00';
        $projection->import([$case => $fixture]);
        $event['id'] = $uuid();
        $event['object']['id'] = $uuid();
        $event['object']['metadata']['order_id'] = $late;
        $event['object']['amount']['value'] = '5.00';
        $event['object']['captured_at'] = '2025-01-01T18:59:00+03:00';
        assert($send($event) === 204 && $worker->processNext());
        $outcome = $db->prepare('SELECT outcome FROM gateway_notifications WHERE event_id=?');
        $outcome->execute([$event['id']]);
        $success = in_array($case, ['free','protected'], true);
        assert($outcome->fetchColumn() === ($success ? 'recovered' : 'refund_required_'.$case));
        $event['id'] = $uuid();
        assert($send($event) === 204 && $worker->processNext());
        $count = $db->prepare('SELECT count(*) FROM registrations r JOIN registration_confirmations c ON c.registration_id=r.id WHERE group_id=?');
        $count->execute([$late]);
        assert($count->fetchColumn() === ($success ? 2 : 0));
        $seats = $db->prepare('SELECT allocation_key FROM seat_allocations WHERE event_id=? AND expires_at IS NULL');
        $seats->execute([$case]);
        assert($seats->fetchAll(PDO::FETCH_COLUMN) === ($success ? [$late,$late] : ['another']));
    }
    assert($db->query('SELECT count(*) FROM payment_refunds')->fetchColumn() === 2);
    $fixture = array_replace($batch[$id], ['id' => 'cancellation','hallCapacity' => 1]);
    $projection->import(['cancellation' => $fixture]);
    $pending = $service->reserve('cancellation', 'owner', 'order', [['name' => 'Коллега','email' => 'person@example.invalid','mode' => 'hall']]);
    assert($service->beginPayment('cancellation', $pending));
    $event['event'] = 'payment.canceled';
    $event['object'] = ['id' => $uuid(),'metadata' => ['order_id' => $pending],'amount' => ['value' => '5.00','currency' => 'RUB'],
        'status' => 'canceled','paid' => false];
    foreach (['payment_conflict','nonpayment_confirmed','already_processed'] as $expected) {
        $event['id'] = $uuid();
        if ($expected !== 'payment_conflict') {
            $event['object']['amount']['value'] = '2.50';
        }
        assert($send($event) === 204 && $worker->processNext());
        $outcome->execute([$event['id']]);
        assert($outcome->fetchColumn() === $expected);
        $seats->execute(['cancellation']);
        assert(!$seats->fetchColumn());
        $left = $db->query("SELECT count(*) FROM seat_allocations WHERE event_id='cancellation'")->fetchColumn();
        assert($left === ($expected === 'payment_conflict' ? 1 : 0));
    }
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
