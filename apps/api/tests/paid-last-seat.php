<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;
use App\Seats\SeatInventory;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$holds = new PaidHold($db);
$reserve = static function ($event, $owner) use ($holds) {
    try {
        return $holds->reserve($event, $owner, 'order', [['name' => 'Участник','email' => "$owner@example.invalid",'mode' => 'hall']]);
    } catch (DomainException $error) {
        if ($error->getMessage() !== 'insufficient') {
            throw $error;
        }
        return 'insufficient';
    }
};
if (($argv[1] ?? '') === 'worker') {
    echo $argv[3] === 'payment' ? (int)(new PaymentNotifications($db))->processNext() : $reserve($argv[2], $argv[3]);
    exit;
}

$schema = 'last_seat_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema -c statement_timeout=10000");
    putenv("PGAPPNAME=$schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $sample = EventBatch::parse(file_get_contents('http://export:8090/events'))['print-studio'];
    foreach (['holds','timely','late-payment-first','late-hold-first'] as $event) {
        $projection->import([array_replace($sample, ['id' => $event,'format' => 'onsite','price' => '2.50','hallCapacity' => 1,
            'registrationOpensAt' => '2000-01-01T00:00:00Z','startsAt' => '2100-01-01T00:00:00Z'])]);
        $actors = ['first','second'];
        if ($event !== 'holds') {
            $hold = $reserve($event, 'original');
            assert($holds->beginPayment($event, $hold));
            $holds->authorizeSend($event, $hold);
            $db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes' WHERE hold_id=?")->execute([$hold]);
            $db->prepare("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes' WHERE allocation_key=?")->execute([$hold]);
            $expires = $db->prepare('SELECT expires_at FROM paid_hold_requests WHERE hold_id=?');
            $expires->execute([$hold]);
            $time = new DateTimeImmutable($expires->fetchColumn());
            if ($event !== 'timely') {
                // Место уже свободно: позднюю оплату можно восстановить только при наличии места.
                $db->prepare('DELETE FROM seat_allocations WHERE allocation_key=?')->execute([$hold]);
                $time = $time->modify('+1 minute');
            }
            $payload = ['event' => 'payment.succeeded','object' => [
                'id' => $db->query('SELECT gen_random_uuid()')->fetchColumn(),'metadata' => ['order_id' => $hold],
                'amount' => ['value' => '2.50','currency' => 'RUB'],'paid' => true,'status' => 'succeeded','captured_at' => $time->format('Y-m-d\TH:i:s.uP'),
            ]];
            $enqueue = $db->prepare('INSERT INTO gateway_notifications(event_id,payload) VALUES(gen_random_uuid(),?::jsonb) RETURNING event_id');
            $enqueue->execute([json_encode($payload, JSON_THROW_ON_ERROR)]);
            $notification = $enqueue->fetchColumn();
            $actors = $event === 'late-payment-first' ? ['payment','challenger'] : ['challenger','payment'];
        }

        $db->beginTransaction();
        $db->prepare('SELECT id FROM events WHERE id=? FOR UPDATE')->execute([$event]);
        $workers = [];
        $results = [];
        try {
            foreach ($actors as $actor) {
                $process = proc_open([PHP_BINARY,'-d','zend.assertions=1',__FILE__,'worker',$event,$actor], [1 => ['pipe','w']], $pipes);
                $workers[$actor] = [$process,$pipes[1]];
                $deadline = microtime(true) + 4;
                do {
                    $db->query('SELECT pg_stat_clear_snapshot()');
                    $waiting = $db->query("SELECT count(*) FROM pg_stat_activity WHERE application_name='$schema' AND wait_event_type='Lock'")->fetchColumn();
                    if ($waiting === count($workers)) {
                        break;
                    }
                    usleep(10000);
                } while (microtime(true) < $deadline);
                assert($waiting === count($workers), "Операция $actor не дождалась блокировки");
            }
            $db->commit();
        } finally {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            foreach ($workers as $actor => [$process,$pipe]) {
                $results[$actor] = stream_get_contents($pipe);
                fclose($pipe);
                $codes[$actor] = proc_close($process);
            }
        }
        foreach ($actors as $actor) {
            assert($codes[$actor] === 0);
        }
        $availability = (new SeatInventory($db))->availability($event);
        assert($availability['remaining'] === 0 && !$availability['overCapacity']);
        $seats = $db->prepare('SELECT booker_id,expires_at IS NULL AS confirmed FROM seat_allocations WHERE event_id=?');
        $seats->execute([$event]);
        $rows = $seats->fetchAll(PDO::FETCH_ASSOC);
        assert(count($rows) === 1);
        foreach ($actors as $actor) {
            if ($actor !== 'payment') {
                assert($reserve($event, $actor) === $results[$actor]);
            }
        }
        if ($event === 'holds') {
            assert($results['first'] !== 'insufficient' && $results['second'] === 'insufficient');
            assert($rows[0] === ['booker_id' => 'first','confirmed' => false]);
        } else {
            $paid = $event !== 'late-hold-first';
            $outcome = $db->prepare('SELECT outcome FROM gateway_notifications WHERE event_id=?');
            $outcome->execute([$notification]);
            assert($outcome->fetchColumn() === match ($event) {
                'timely' => 'confirmed','late-payment-first' => 'recovered',default => 'refund_required_insufficient',
            });
            assert($results['payment'] === '1' && ($results['challenger'] === 'insufficient') === $paid);
            assert($rows[0] === ['booker_id' => $paid ? 'original' : 'challenger','confirmed' => $paid]);
            $count = $db->prepare('SELECT count(*) FROM registrations WHERE group_id=?');
            $count->execute([$hold]);
            assert($count->fetchColumn() === (int)$paid);
            $refund = $db->prepare('SELECT count(*) FROM payment_refunds WHERE payment_id=?');
            $refund->execute([$payload['object']['id']]);
            assert($refund->fetchColumn() === (int)!$paid);
        }
        echo "$event: две ожидающие операции, одно занятое место.\n";
    }
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
