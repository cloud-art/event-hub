<?php

use App\Account\{AccountConfig,AccountEventsController,AccountOrigin,SessionGuard};
use App\Content\EventProjection;
use App\Infrastructure\Database\ConnectionFactory;
use App\Registration\{GroupPayment,HoldWithdrawalController,PaidHold,PaymentNotifications,PaymentReconciliation};
use GuzzleHttp\{Client,HandlerStack,Middleware};
use GuzzleHttp\Exception\ConnectException;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\Psr7\Response;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
require __DIR__.'/fixtures/app-service.php';

// Контроллер кабинета так, как его собирает контейнер: каждый экземпляр открывает своё соединение.
function accountEvents(): AccountEventsController
{
    $config = new AccountConfig();
    return new AccountEventsController(new SessionGuard(new ConnectionFactory(), new AccountOrigin($config)), $config);
}
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная тестовая схема и включённые assertions.');
}
if (($argv[1] ?? null) === 'withdraw') {
    [$script,$command,$event,$id,$at,$accepted] = $argv;
    $request = Request::create('/?acceptedPaidOutcome='.$accepted, 'DELETE', server:[
        'HTTP_AUTHORIZATION' => 'Bearer '.getenv('TEST_OWNER_TOKEN'),'REQUEST_TIME_FLOAT' => (float)$at]);
    echo appService(HoldWithdrawalController::class)->withdraw($request, $event, $id)->getStatusCode();
    exit;
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'withdrawal_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema -c statement_timeout=5000");
    $projection = new EventProjection($db);
    $projection->migrate();
    $db->exec("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('owner@example.invalid','-',now())");
    $token = bin2hex(random_bytes(32));
    $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
        VALUES (1,'token',?,now()+interval '1 hour',?)")->execute([hash('sha256', $token),hash('sha256', 'refresh')]);
    $at = time() + 30;
    $holds = new PaidHold($db);
    $reserve = function ($event, $seconds, $count = 1) use ($projection, $at, $holds) {
        $projection->import([['id' => $event,'published' => true,'format' => 'onsite','hallCapacity' => $count,'price' => '2.50',
            'registrationOpensAt' => '2000-01-01T00:00:00Z','startsAt' => gmdate(DATE_ATOM, $at + $seconds)]]);
        $id = $holds->reserve($event, '1', 'order', array_map(fn ($n) =>
            ['name' => 'Тест','email' => "person$n@example.invalid",'mode' => 'hall'], range(1, $count)));
        assert($holds->beginPayment($event, $id));
        return $id;
    };
    $withdraw = fn ($event, $id, $time, $accepted) => appService(HoldWithdrawalController::class)->withdraw(
        Request::create($accepted === null ? '/' : '/?acceptedPaidOutcome='.$accepted, 'DELETE', server:[
            'HTTP_AUTHORIZATION' => 'Bearer '.$token,'REQUEST_TIME_FLOAT' => $time]),
        $event,
        $id
    )->getStatusCode();
    $worker = new PaymentNotifications($db);
    $one = function ($sql, $param) use ($db) {
        $q = $db->prepare($sql);
        $q->execute([$param]);
        return $q->fetchColumn();
    };
    foreach ([[-1,86400],[-1,86399],[-1,1800],[-1,1799],[0,1800],[1,1799]] as [$delta,$seconds]) {
        $accepted = $seconds >= 86400 ? 'cancel_full_refund' : ($seconds >= 1800 ? 'cancel_no_refund' : 'keep_paid_group');
        foreach ([false,true] as $paidFirst) {
            $event = "case-$delta-$seconds-".(int)$paidFirst;
            $id = $reserve($event, $seconds);
            $holds->authorizeSend($event, $id);
            $payment = $db->query('SELECT gen_random_uuid()')->fetchColumn();
            $apply = function ($commit = true) use ($db, $worker, $id, $payment, $at, $delta) {
                $db->beginTransaction();
                $worker->applyStatus('payment.succeeded', ['id' => $payment,'metadata' => ['order_id' => $id],
                    'status' => 'succeeded','paid' => true,'amount' => ['value' => '2.50','currency' => 'RUB'],
                    'captured_at' => gmdate(DATE_ATOM, $at + $delta)]);
                if ($commit) {
                    $db->commit();
                }
            };
            $settledStatus = $delta === 0 ? 202 : ($delta < 0 && $seconds < 1800 ? 409 : 204);
            if ($paidFirst) {
                $apply(false);
                $child = proc_open(
                    [PHP_BINARY,'-d','zend.assertions=1',__FILE__,'withdraw',$event,$id,(string)$at,$accepted],
                    [1 => ['pipe','w']],
                    $pipes,
                    null,
                    ['PGAPPNAME' => $schema,'TEST_OWNER_TOKEN' => $token] + getenv()
                );
                try {
                    $deadline = microtime(true) + 3;
                    do {
                        $db->exec('SELECT pg_stat_clear_snapshot()');
                        $waiting = $one('SELECT EXISTS(SELECT FROM pg_stat_activity WHERE application_name=?
                            AND pg_backend_pid()=ANY(pg_blocking_pids(pid)))', $schema);
                        if (!$waiting) {
                            usleep(10000);
                        }
                    } while (!$waiting && microtime(true) < $deadline);
                    assert($waiting, 'Отказ не дождался блокировки именно этой транзакции оплаты');
                } finally {
                    $db->commit();
                    $status = stream_get_contents($pipes[1]);
                    fclose($pipes[1]);
                    $exit = proc_close($child);
                }
                assert($exit === 0 && $status === (string)$settledStatus);
            } else {
                assert($withdraw($event, $id, $at, $accepted) === 202);
            }
            $apply();
            assert($withdraw($event, $id, $at + 120, $accepted) === $settledStatus);
            $apply();
            assert((int)$one('SELECT extract(epoch FROM withdrawal_requested_at) FROM paid_hold_requests WHERE hold_id=?', $id) === $at);
            if ($delta === 0) {
                assert($one('SELECT reconcile_outcome FROM paid_payment_attempts WHERE hold_id=?', $id) === 'withdrawal_time_conflict');
                assert((new \App\Registration\CheckoutState($db))->read($event, $id, '1', 'https://pay.invalid')
                    === ['groupId' => $id,'status' => 'checking']);
                $response = accountEvents()->read(
                    Request::create('/', 'GET', server:['HTTP_AUTHORIZATION' => 'Bearer '.$token]),
                    $event
                );
                assert($response->getStatusCode() === 200);
                $detail = json_decode($response->getContent(), true, flags:JSON_THROW_ON_ERROR);
                assert(array_column($detail['payments'], 'status', 'groupId') === [$id => 'checking']);
                assert(count($detail['registrations']) === (int)$paidFirst && $detail['history'] === []);
                foreach ($detail['holds'] ?? [] as $item) {
                    assert(!isset($item['paymentUrl']) && !isset($item['startPayment']));
                }
                assert($one('SELECT count(*) FROM registrations WHERE group_id=? AND cancelled_at IS NULL', $id) === (int)$paidFirst);
                assert($one('SELECT count(*) FROM seat_allocations WHERE allocation_key=?', $id) === 1);
            } else {
                $active = (int)($delta < 0 && $seconds < 1800);
                assert($one('SELECT count(*) FROM seat_allocations WHERE allocation_key=?', $id) === $active);
                assert($one('SELECT count(*) FROM registrations WHERE group_id=? AND cancelled_at IS NULL', $id) === $active);
                assert($one('SELECT count(*) FROM registration_confirmations c JOIN registrations r ON r.id=c.registration_id
                    WHERE r.group_id=?', $id) === ($active ?: ($delta < 0 ? 2 : 0)));
            }
            assert((float)$one("SELECT sum((request_body::json->'amount'->>'value')::numeric) FROM payment_refunds WHERE payment_id=?", $payment)
                === ($delta > 0 || $seconds >= 86400 ? 2.5 : 0.0));
        }
    }

    $id = $reserve('partial', 90000, 2);
    $holds->authorizeSend('partial', $id);
    $payment = $db->query('SELECT gen_random_uuid()')->fetchColumn();
    $db->beginTransaction();
    assert($worker->applyStatus('payment.succeeded', ['id' => $payment,'metadata' => ['order_id' => $id],
        'status' => 'succeeded','paid' => true,'amount' => ['value' => '5.00','currency' => 'RUB'],
        'captured_at' => gmdate(DATE_ATOM, $at + 1)]) === 'confirmed');
    $db->commit();
    $db->prepare("UPDATE registration_confirmations SET sent_at=now() WHERE registration_id IN
        (SELECT id FROM registrations WHERE group_id=? AND email='person1@example.invalid')")->execute([$id]);
    $db->prepare("UPDATE registrations SET cancelled_at=now(),cancellation_event_start=now()+interval '2 days'
        WHERE group_id=? AND email='person1@example.invalid'")->execute([$id]);
    assert($one('SELECT count(*) FROM payment_refunds WHERE payment_id=?', $payment) === 1);
    assert($withdraw('partial', strtoupper($id), $at, 'cancel_full_refund') === 204);
    assert($one('SELECT count(*) FROM seat_allocations WHERE allocation_key=?', $id) === 0);
    assert($withdraw('partial', $id, $at + 60, 'cancel_full_refund') === 204);
    assert($one("SELECT sum((request_body::json->'amount'->>'value')::numeric) FROM payment_refunds WHERE payment_id=?", $payment) === '5.00');
    assert($one('SELECT count(*) FROM payment_refunds WHERE payment_id=?', $payment) === 2);
    $db->prepare('UPDATE payment_refunds SET review_required=true WHERE payment_id=? AND registration_id IS NOT NULL')->execute([$payment]);
    $db->prepare('UPDATE payment_refunds SET refund_id=gen_random_uuid() WHERE payment_id=? AND registration_id IS NULL')->execute([$payment]);
    $status = fn () => (new \App\Registration\CheckoutState($db))->read('partial', $id, '1', '')['status'];
    assert($status() === 'refunding');
    $detail = accountEvents()->read(
        Request::create('/', 'GET', server:['HTTP_AUTHORIZATION' => 'Bearer '.$token]),
        'partial'
    );
    assert(json_decode($detail->getContent(), true, flags:JSON_THROW_ON_ERROR)['payments'][0]['status'] === 'refunding');
    // Проверяем содержимое перед передачей SMTP, не отправляя письмо во внешний сервис.
    $mail = new class () {
        public static string $text;
        // Подмена сервиса RegistrationMail: PaymentRefunds вызывает deliver() (до refactor-api-payments-module — статический send()).
        public static function deliver(string $smtp, string $to, string $subject, string $text, string $key): null
        {
            self::$text = $text;
            return null;
        }
    };
    class_alias($mail::class, \App\Registration\RegistrationMail::class);
    assert((new \App\Registration\PaymentRefunds($db, new Client(), new \App\Registration\RegistrationMail()))->deliverNext('smtp://unused'));
    assert($mail::$text === 'Возвращена часть оплаты: 2.50 руб.');
    $db->prepare('UPDATE payment_refunds SET review_required=false,refund_id=gen_random_uuid()
        WHERE payment_id=? AND registration_id IS NOT NULL')->execute([$payment]);
    assert($status() === 'refunded');
    assert($one("SELECT count(*) FROM registration_confirmations c JOIN registrations r ON r.id=c.registration_id
        WHERE group_id=? AND c.sent_at IS NOT NULL AND delivery_key='confirmation'", $id) === 1);

    $mock = new MockHandler();
    $stack = HandlerStack::create($mock);
    $history = [];
    $stack->push(Middleware::history($history));
    $requests = static function (array $history, int $expected): array {
        assert(count($history) === $expected);
        return array_column($history, 'request');
    };
    $gateway = new Client(['handler' => $stack]);
    $payments = new GroupPayment($db, $gateway);
    $reconcile = new PaymentReconciliation($db, $gateway);
    foreach (['prepared','authorized','legacy'] as $state) {
        $id = $reserve($state, 3600);
        if ($state === 'authorized') {
            $holds->authorizeSend($state, $id); // Остановка после разрешения, до HTTP.
        } elseif ($state === 'legacy') {
            $db->prepare('UPDATE paid_payment_attempts SET send_state=NULL WHERE hold_id=?')->execute([$id]);
        }
        assert($withdraw($state, $id, $at, $state === 'prepared' ? null : 'cancel_no_refund') === ($state === 'prepared' ? 204 : 202));
        $db->prepare('UPDATE paid_payment_attempts SET reconcile_after=now() WHERE hold_id=?')->execute([$id]);
        assert(!$reconcile->processNext());
        try {
            $payments->create($state, $id);
            throw new RuntimeException('После отзыва разрешена отправка');
        } catch (DomainException $error) {
            assert($error->getMessage() === 'payment_unavailable');
        }
        assert($one('SELECT count(*) FROM seat_allocations WHERE allocation_key=?', $id) === (int)($state !== 'prepared'));
    }
    $requests($history, 0);
    $id = $reserve('retry', 3600);
    $payment = $db->query('SELECT gen_random_uuid()')->fetchColumn();
    $receipt = new ArrayObject();
    $mock->append(function ($request) use ($receipt, $payment) {
        $receipt->exchangeArray(['id' => $payment] + json_decode((string)$request->getBody(), true, flags:JSON_THROW_ON_ERROR));
        return \GuzzleHttp\Promise\Create::rejectionFor(new ConnectException('Платёж создан до таймаута ответа', $request));
    }, function () use ($receipt) {
        return new Response(200, [], json_encode($receipt->getArrayCopy(), JSON_THROW_ON_ERROR));
    });
    try {
        $payments->create('retry', $id);
        throw new RuntimeException('Ожидался неизвестный исход');
    } catch (DomainException $error) {
        assert($error->getMessage() === 'payment_result_unknown');
    }
    $db->prepare('UPDATE paid_payment_attempts SET reconcile_after=now() WHERE hold_id=?')->execute([$id]);
    assert($reconcile->processNext());
    foreach ($requests($history, 2) as $post) {
        assert($post->getHeaderLine('Idempotency-Key') === $id);
        assert((string)$post->getBody() === $one('SELECT request_body FROM paid_payment_attempts WHERE hold_id=?', $id));
    }
    assert($withdraw('retry', $id, $at, 'cancel_no_refund') === 202);
    $mock->append(new Response(200, [], json_encode($receipt->getArrayCopy() + ['status' => 'pending'])));
    $db->prepare('UPDATE paid_payment_attempts SET reconcile_after=now() WHERE hold_id=?')->execute([$id]);
    assert($reconcile->processNext());
    $last = $requests($history, 3)[2];
    assert($last->getMethod() === 'GET' && $last->getUri()->getPath() === '/v1/payments/'.$payment);
    echo "Порядок оплаты, отказа и разрешения отправки: OK\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
