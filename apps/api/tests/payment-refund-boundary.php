<?php

use App\Account\{AccountConfig,AccountEventsController,AccountOrigin,SessionGuard};
use App\Content\EventProjection;
use App\Infrastructure\Database\ConnectionFactory;
use App\Registration\{CheckoutState,PaidHold,PaymentNotifications,PaymentRefunds};
use GuzzleHttp\Client;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\Psr7\Response;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';

// Контроллер кабинета так, как его собирает контейнер: каждый экземпляр открывает своё соединение.
function accountEvents(): AccountEventsController
{
    $config = new AccountConfig();
    return new AccountEventsController(new SessionGuard(new ConnectionFactory(), new AccountOrigin($config)), $config);
}
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная тестовая база и включённые assertions.');
}
$connect = static fn () => new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db = $connect();
$schema = 'refund_boundary_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    putenv("PGOPTIONS=-c search_path=$schema -c statement_timeout=3000");
    $db->exec("SET search_path TO $schema");
    $second = $connect();
    $projection = new EventProjection($db);
    $projection->migrate();
    $db->exec("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('owner@example.invalid','-',now())");
    $token = bin2hex(random_bytes(32));
    $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
        VALUES (1,'token',?,now()+interval '1 hour',?)")->execute([hash('sha256', $token),hash('sha256', 'refresh')]);
    $at = time() + 30;
    $holds = new PaidHold($db);
    $worker = new PaymentNotifications($db);
    $reserve = function ($event, $seats, $seconds) use ($db, $holds, $at, $projection) {
        $projection->import([['id' => $event,'published' => true,'format' => 'onsite','price' => '2.50','hallCapacity' => $seats,
            'registrationOpensAt' => '2000-01-01T00:00:00Z','startsAt' => gmdate(DATE_ATOM, $at + $seconds)]]);
        $hold = $holds->reserve($event, '1', 'order', array_map(fn ($i) =>
            ['name' => 'Участник','email' => "person$i@example.invalid",'mode' => 'hall'], range(1, $seats)));
        assert($holds->beginPayment($event, $hold));
        $holds->authorizeSend($event, $hold);
        return [$hold,$db->query('SELECT gen_random_uuid()')->fetchColumn()];
    };
    $apply = function ($hold, $payment, $time, $amount) use ($db, $worker) {
        $db->beginTransaction();
        $outcome = $worker->applyStatus('payment.succeeded', ['id' => $payment,'metadata' => ['order_id' => $hold],
            'paid' => true,'status' => 'succeeded','captured_at' => gmdate(DATE_ATOM, $time),
            'amount' => ['value' => $amount,'currency' => 'RUB']]);
        $db->commit();
        return $outcome;
    };
    $status = function ($event, $hold, $expected) use ($db, $token) {
        assert((new CheckoutState($db))->read($event, $hold, '1', '')['status'] === $expected);
        $response = accountEvents()->read(Request::create('/', 'GET', server:[
            'HTTP_AUTHORIZATION' => 'Bearer '.$token]), $event);
        assert($response->getStatusCode() === 200);
        $detail = json_decode($response->getContent(), true, flags:JSON_THROW_ON_ERROR);
        assert(array_column($detail['payments'], 'status', 'groupId') === [$hold => $expected]);
        return $detail;
    };
    foreach (['queued','in-flight','completed','unknown'] as $event) {
        [$hold,$payment] = $reserve($event, 1, 3600);
        $capture = $at + 3601;
        assert($apply($hold, $payment, $capture, '2.50') === 'refund_after_start');
        $conflict = function () use ($db, $worker, $hold, $capture, $event) {
            $db->beginTransaction();
            $db->prepare('SELECT id FROM events WHERE id=? FOR UPDATE')->execute([$event]);
            $db->prepare('UPDATE paid_hold_requests SET withdrawal_requested_at=to_timestamp(?) WHERE hold_id=?')
                ->execute([$capture,$hold]);
            assert($worker->applyCapturedWithdrawal($hold) === 'withdrawal_time_conflict');
        };
        $mock = new MockHandler();
        $sender = new PaymentRefunds($second, new Client(['handler' => $mock]), new \App\Registration\RegistrationMail());
        if ($event === 'queued') {
            $conflict();
            assert(!$sender->processNext());
            $db->commit();
            assert(!$sender->processNext() && $mock->getLastRequest() === null);
            $status($event, $hold, 'checking');
        } else {
            $mock->append(function ($request) use ($event, $conflict, $db, $status, $hold, $payment) {
                if ($event !== 'completed') {
                    $conflict();
                    $db->commit();
                    $status($event, $hold, 'refunding');
                }
                if ($event === 'unknown') {
                    throw new \GuzzleHttp\Exception\ConnectException('Ответ потерян', $request);
                }
                return new Response(200, [], json_encode(['id' => $db->query('SELECT gen_random_uuid()')->fetchColumn(),
                    'status' => 'succeeded','payment_id' => $payment,'amount' => ['value' => '2.50','currency' => 'RUB']]));
            });
            assert($sender->processNext());
            if ($event === 'completed') {
                $conflict();
                $db->commit();
            }
            $db->prepare('UPDATE payment_refunds SET available_at=now() WHERE payment_id=?')->execute([$payment]);
            assert(!$sender->processNext());
            $status($event, $hold, $event === 'unknown' ? 'refunding' : 'refunded');
        }
        assert($apply($hold, $payment, $capture, '2.50') === 'withdrawal_time_conflict');
    }

    [$hold,$payment] = $reserve('individual', 2, 90000);
    assert($apply($hold, $payment, $at, '5.00') === 'confirmed');
    $cancel = $db->prepare("UPDATE registrations SET cancelled_at=now(),cancellation_event_start=now()+interval '2 days'
        WHERE group_id=? AND email=?");
    $finish = $db->prepare('UPDATE payment_refunds SET refund_id=gen_random_uuid() WHERE payment_id=? AND refund_id IS NULL');
    $cancel->execute([$hold,'person1@example.invalid']);
    $finish->execute([$payment]);
    assert(count($status('individual', $hold, 'confirmed')['registrations']) === 1);
    $cancel->execute([$hold,'person2@example.invalid']);
    $status('individual', $hold, 'refunding');
    $finish->execute([$payment]);
    $status('individual', $hold, 'refunded');

    foreach ([-1,1] as $delta) {
        $event = "legacy-$delta";
        [$hold,$payment] = $reserve($event, 1, 7200);
        $db->prepare('UPDATE paid_hold_requests SET withdrawal_requested_at=to_timestamp(?),
            withdrawal_event_start=to_timestamp(?) WHERE hold_id=?')->execute([$at,$at + 7200,$hold]);
        assert($apply($hold, $payment, $at + $delta, '2.50') === ($delta < 0 ? 'confirmed' : 'refund_after_withdrawal'));
        $detail = $status($event, $hold, $delta < 0 ? 'confirmed' : 'refunding');
        assert(count($detail['registrations']) === (int)($delta < 0));
        $count = $db->prepare('SELECT count(*) FROM seat_allocations WHERE allocation_key=? AND expires_at IS NULL');
        $count->execute([$hold]);
        assert($count->fetchColumn() === (int)($delta < 0));
        $count = $db->prepare('SELECT count(*) FROM payment_refunds WHERE payment_id=?');
        $count->execute([$payment]);
        assert($count->fetchColumn() === (int)($delta > 0));
    }
    echo "Проверены конфликт возврата, обе модели отмены мест и старый отказ без согласия.\n";
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
