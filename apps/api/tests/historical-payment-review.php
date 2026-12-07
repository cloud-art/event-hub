<?php

use App\Content\EventProjection;
use App\Registration\HistoricalPaymentReview;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;
use App\Registration\PaymentRefunds;
use GuzzleHttp\Client;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Middleware;
use GuzzleHttp\Psr7\Response;
use Psr\Http\Message\RequestInterface;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная тестовая база и включённые assertions.');
}
$connect = static fn () => new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db = $connect();
$normal = $connect();
$schema = 'historical_review_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    foreach ([$db,$normal] as $connection) {
        $connection->exec("SET search_path TO $schema");
        $connection->exec("SET statement_timeout='5s'");
    }
    $projection = new EventProjection($db);
    $projection->migrate();
    $event = ['published' => true,'format' => 'onsite','price' => '2.50','hallCapacity' => 3,
        'registrationOpensAt' => '2000-01-01T00:00:00Z','startsAt' => '2100-01-01T00:00:00Z'];
    $projection->import([['id' => 'review'] + $event]);
    $holds = new PaidHold($db);
    $hold = $holds->reserve('review', '1', 'group', array_map(static fn ($n) => [
        'name' => 'Участник','email' => "$n@example.invalid",'mode' => 'hall',
    ], [1,2,3]));
    assert($holds->beginPayment('review', $hold));
    $payment = $db->query('SELECT gen_random_uuid()')->fetchColumn();
    $capture = (new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP');
    $paid = ['id' => $payment,'metadata' => ['order_id' => $hold],'status' => 'succeeded','paid' => true,
        'amount' => ['currency' => 'RUB','value' => '7.50'],'captured_at' => $capture,
        'refunded_amount' => ['currency' => 'RUB','value' => '0.00']];
    $payments = new MockHandler();
    $stack = HandlerStack::create($payments);
    $stack->push(Middleware::mapRequest(static function (RequestInterface $request) use (&$paid, $payments): RequestInterface {
        assert($request->getMethod() === 'GET' && $request->getUri()->getPath() === '/v1/payments/'.strtolower($paid['id']));
        $payments->append(new Response(200, [], json_encode($paid, JSON_THROW_ON_ERROR)));
        return $request;
    }));
    $review = new HistoricalPaymentReview($db, new Client(['handler' => $stack]));
    $db->beginTransaction();
    assert((new PaymentNotifications($db))->applyStatus('payment.succeeded', $paid) === 'confirmed');
    $db->commit();
    [$old,$other,$unknown] = $db->query('SELECT id FROM registrations ORDER BY email')->fetchAll(PDO::FETCH_COLUMN);
    // Историческая отмена не запускала триггер 024. Добавляем снимок начала уже после отмены.
    $db->prepare("UPDATE registrations SET cancelled_at=now()+interval '1 minute' WHERE id IN (?,?)")->execute([$old,$unknown]);
    $snapshot = $db->prepare("UPDATE registrations SET cancellation_event_start=cancelled_at+interval '24 hours' WHERE id=?");
    $snapshot->execute([$old]);
    $prior = $review->inspect('cancellation', $old);
    assert($prior['result'] === 'eligible' && $prior === $review->inspect('cancellation', $old));
    assert($review->inspect('cancellation', $unknown)['result'] === 'missing_historical_start');
    $db->exec("UPDATE paid_hold_requests SET unit_price=2.51");
    assert($review->inspect('cancellation', $old)['result'] === 'missing_historical_price');
    $db->exec("UPDATE paid_hold_requests SET unit_price=2.50");
    assert($db->query('SELECT count(*) FROM historical_payment_review')->fetchColumn() === 0);
    assert($db->query('SELECT count(*) FROM payment_refunds')->fetchColumn() === 0);

    $normal->prepare("UPDATE registrations SET cancelled_at=now(),cancellation_event_start=now()+interval '25 hours' WHERE id=?")
        ->execute([$other]);
    // Пока обычный обработчик ждёт ответ шлюза, команда на втором соединении пытается применить старое разрешение.
    $paid['refunded_amount']['value'] = '2.50';
    $refund = static function (RequestInterface $request) use ($review, $old, $prior, $paid, $normal): Response {
        assert($request->getMethod() === 'POST');
        assert($review->inspect('cancellation', $old, $prior['proof'])['result'] === 'pending_refund');
        return new Response(200, [], json_encode([
            'id' => $normal->query('SELECT gen_random_uuid()')->fetchColumn(),'payment_id' => strtoupper($paid['id']),
            'status' => 'succeeded','amount' => $paid['refunded_amount'],
        ], JSON_THROW_ON_ERROR));
    };
    $worker = new PaymentRefunds($normal, new Client(['handler' => new MockHandler([$refund])]), new \App\Registration\RegistrationMail());
    assert($worker->processNext());
    assert($review->inspect('cancellation', $old, $prior['proof'])['result'] === 'facts_changed');
    $paid['refunded_amount']['value'] = '3.00';
    assert($review->inspect('cancellation', $old)['result'] === 'refund_balance_mismatch');
    $paid['refunded_amount']['value'] = '2.50';
    $fresh = $review->inspect('cancellation', $old);
    assert($fresh['result'] === 'eligible');
    $concurrentRead = static function (RequestInterface $request) use ($review, $old, $fresh, $paid): Response {
        assert($request->getMethod() === 'GET');
        $reserved = $review->inspect('cancellation', $old, $fresh['proof']);
        assert($reserved['result'] === 'reserved');
        return new Response(200, [], json_encode($paid, JSON_THROW_ON_ERROR));
    };
    $parallel = new HistoricalPaymentReview($normal, new Client(['handler' => new MockHandler([$concurrentRead])]));
    $repeat = $parallel->inspect('cancellation', $old, $fresh['proof']);
    $recorded = $db->prepare("SELECT refund_operation FROM historical_payment_review
        WHERE kind='cancellation' AND candidate=? AND approval=? AND result='reserved'");
    $recorded->execute([$old,$fresh['proof']]);
    $operation = $recorded->fetchColumn();
    assert(is_string($operation) && $repeat['result'] === 'already_applied' && $repeat['operation'] === $operation);
    assert($db->query("SELECT sum((request_body::json#>>'{amount,value}')::numeric) FROM payment_refunds")->fetchColumn() === '5.00');
    $db->exec('UPDATE payment_refunds SET review_required=true WHERE refund_id IS NULL');
    assert($review->inspect('cancellation', $old)['result'] === 'unknown_refund');

    $projection->import([['id' => 'late'] + $event]);
    $late = $holds->reserve('late', '1', 'late', [['name' => 'Участник','email' => 'late@example.invalid','mode' => 'hall']]);
    assert($holds->beginPayment('late', $late));
    $start = (new DateTimeImmutable('+5 minutes'))->format(DATE_ATOM);
    $projection->import([['id' => 'late','startsAt' => $start] + $event]);
    $paid['metadata']['order_id'] = strtoupper($late);
    $paid['id'] = strtoupper($db->query('SELECT gen_random_uuid()')->fetchColumn());
    $paid['amount']['value'] = '2.50';
    $paid['refunded_amount']['value'] = '0.00';
    $paid['captured_at'] = (new DateTimeImmutable($start))->modify('+1 second')->format(DATE_ATOM);
    $notification = $db->prepare("INSERT INTO gateway_notifications(event_id,payload,outcome)
        VALUES(gen_random_uuid(),?,'deferred_recovery') RETURNING event_id");
    $notification->execute([json_encode(['event' => 'payment.succeeded','object' => $paid], JSON_THROW_ON_ERROR)]);
    $id = $notification->fetchColumn();
    $db->prepare("UPDATE paid_payment_attempts SET reconcile_outcome='deferred_recovery' WHERE hold_id=?")->execute([$late]);
    assert($review->inspect('attempt', $late)['result'] === 'missing_payment_identity');
    $candidate = $review->inspect('notification', $id);
    assert($candidate['result'] === 'eligible');
    $paid['metadata']['order_id'] = $late;
    $paid['id'] = strtolower($paid['id']);
    assert($review->inspect('notification', strtoupper($id)) === $candidate);
    $notification->execute([json_encode(['object' => ['id' => $payment,'metadata' => ['order_id' => strtoupper($late)]]])]);
    $conflict = $notification->fetchColumn();
    assert($review->inspect('notification', $id, $candidate['proof'])['result'] === 'conflicting_payment');
    $db->prepare('DELETE FROM gateway_notifications WHERE event_id=?')->execute([$conflict]);
    $withdrawn = $db->prepare('UPDATE paid_hold_requests SET withdrawal_requested_at=?,withdrawal_event_start=? WHERE hold_id=?');
    $withdrawn->execute([$paid['captured_at'],$start,$late]);
    assert($review->inspect('notification', $id)['result'] !== 'eligible');
    $withdrawn->execute([(new DateTimeImmutable($paid['captured_at']))->modify('+1 second')->format(DATE_ATOM),$start,$late]);
    assert($review->inspect('notification', $id, $candidate['proof'])['result'] === 'facts_changed');
    $candidate = $review->inspect('notification', $id);
    assert($candidate['result'] === 'eligible');
    assert($review->inspect('notification', $id, $candidate['proof'])['result'] === 'reserved');
    assert($review->inspect('notification', $id, $candidate['proof'])['result'] === 'already_applied');
    assert($db->query("SELECT count(*) FROM gateway_notifications WHERE outcome='deferred_recovery'")->fetchColumn() === 1);
    assert($db->query("SELECT count(*) FROM historical_payment_review WHERE result='reserved'")->fetchColumn() === 2);
    assert($db->query('SELECT count(*) FROM registrations')->fetchColumn() === 3);
    echo "Проверены обследование, конкурирующий возврат, изменение фактов и повтор списка.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
