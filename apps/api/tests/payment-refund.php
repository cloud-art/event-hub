<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\ConfirmationDelivery;
use App\Registration\RegistrationCancellationController;
use App\Registration\GroupPayment;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;
use App\Registration\PaymentRefunds;
use GuzzleHttp\Client;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
require __DIR__.'/fixtures/app-service.php';
if (getenv('ISOLATED_REFUND_TEST') !== '1' || (int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельные шлюз с timeout_commit, почта, база и включённые assertions.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'refund_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $batch = EventBatch::parse(file_get_contents('http://export:8090/events'));
    $id = 'print-studio';
    $batch[$id] = array_replace($batch[$id], ['format' => 'onsite','price' => '2.55','hallCapacity' => 2,
        'registrationOpensAt' => '2000-01-01T12:00:00+03:00','startsAt' => '2100-01-01T12:00:00+03:00']);
    $projection->import($batch);
    $payer = $db->query("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('payer@example.invalid','-',now()) RETURNING id")->fetchColumn();
    $hold = (new PaidHold($db))->reserve($id, (string)$payer, 'order', array_map(fn ($n) =>
        ['name' => "Участник $n",'email' => "u$n@example.invalid",'mode' => 'hall'], [1,2]));
    $gateway = new Client(['base_uri' => 'http://gateway:8080','auth' => ['eventhub-shop',getenv('GATEWAY_SECRET')],'timeout' => 4]);
    $payments = new GroupPayment($db, $gateway);
    try {
        $payments->create($id, $hold);
    } catch (DomainException $e) {
        assert($e->getMessage() === 'payment_result_unknown');
    }
    $payment = $payments->create($id, $hold);
    $db->exec("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes'");
    $db->exec("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes'");
    $batch[$id]['hallCapacity'] = 1;
    $projection->import($batch);
    $object = json_decode((string)$gateway->post("/v1/test/payments/$payment/succeed")->getBody(), true, flags:JSON_THROW_ON_ERROR);
    $enqueue = $db->prepare('INSERT INTO gateway_notifications(event_id,payload) VALUES(gen_random_uuid(),?::jsonb)');
    $worker = new PaymentNotifications($db);
    foreach ([1,2] as $_) {
        $enqueue->execute([json_encode(['event' => 'payment.succeeded','object' => $object], JSON_THROW_ON_ERROR)]);
        assert($worker->processNext());
    }
    assert($db->query('SELECT count(*) FROM payment_refunds')->fetchColumn() === 1);
    $jobs = new PaymentRefunds($db, $gateway, new \App\Registration\RegistrationMail());
    assert($jobs->processNext());
    assert($db->query('SELECT refund_id IS NULL FROM payment_refunds')->fetchColumn());
    $mail = new Client(['base_uri' => 'http://smtp:8025','timeout' => 3]);
    $messages = fn () => json_decode((string)$mail->get('/api/v1/messages')->getBody(), true, flags:JSON_THROW_ON_ERROR);
    assert($messages()['total'] === 0);
    $state = fn () => json_decode((string)$gateway->get('/_admin/state')->getBody(), true, flags:JSON_THROW_ON_ERROR);
    $first = $state()['refunds'];
    assert(count($first) === 1 && reset($first)['amount'] === 510);
    $db->exec('UPDATE payment_refunds SET available_at=now()');
    $jobs = new PaymentRefunds($db, $gateway, new \App\Registration\RegistrationMail());
    assert($jobs->processNext() && !$jobs->processNext());
    assert($db->query('SELECT refund_id FROM payment_refunds')->fetchColumn() === array_key_first($first));
    assert($first === $state()['refunds']);
    assert($jobs->deliverNext('smtp://smtp:1025') && !$jobs->deliverNext('smtp://smtp:1025'));
    $inbox = $messages();
    assert($inbox['total'] === 1 && $inbox['messages'][0]['Subject'] === 'Оплата возвращена');
    assert(array_column($inbox['messages'][0]['To'], 'Address') === ['payer@example.invalid']);

    $batch[$id]['hallCapacity'] = 3;
    $projection->import($batch);
    $group = (new PaidHold($db))->reserve($id, (string)$payer, 'shares', array_map(fn ($n) =>
        ['name' => "Участник $n",'email' => $n === 2 ? 'payer@example.invalid' : "member$n@example.invalid",'mode' => 'hall'], [1,2,3]));
    try {
        $payments->create($id, $group);
    } catch (DomainException $e) {
        assert($e->getMessage() === 'payment_result_unknown');
    }
    $payment = $payments->create($id, $group);
    $object = json_decode((string)$gateway->post("/v1/test/payments/$payment/succeed")->getBody(), true, flags:JSON_THROW_ON_ERROR);
    $enqueue->execute([json_encode(['event' => 'payment.succeeded','object' => $object], JSON_THROW_ON_ERROR)]);
    assert($worker->processNext());
    $ids = $db->prepare('SELECT email,id FROM registrations WHERE group_id=?');
    $ids->execute([$group]);
    $members = $ids->fetchAll(PDO::FETCH_KEY_PAIR);
    assert(count($members) === 3);
    $delivery = new ConfirmationDelivery($db, 'smtp://smtp:1025', new \App\Account\AccountOrigin(new \App\Account\AccountConfig()), new \App\Registration\RegistrationMail());
    foreach ($members as $_) {
        assert($delivery->deliverNext());
    }
    assert(!$delivery->deliverNext());
    $seen = array_column($messages()['messages'], 'ID');
    $expectMail = function (string $subject, array $expected) use ($messages, &$seen) {
        $inbox = $messages()['messages'];
        $actual = [];
        foreach ($inbox as $message) {
            if (in_array($message['ID'], $seen, true)) {
                continue;
            }
            assert($message['Subject'] === $subject && count($message['To']) === 1);
            $actual[] = $message['To'][0]['Address'];
        }
        sort($actual);
        assert($actual === $expected);
        $seen = array_column($inbox, 'ID');
    };
    $session = $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
        SELECT id,'token',?,now()+interval '15 minutes',? FROM accounts WHERE email=?");
    $at = strtotime($batch[$id]['startsAt']) - 86400;
    foreach (['member1@example.invalid','payer@example.invalid','member3@example.invalid'] as $email) {
        if ($email !== 'payer@example.invalid') {
            $db->prepare("INSERT INTO accounts(email,password_hash,verified_at) VALUES (?,'-',now())")->execute([$email]);
        }
        $token = bin2hex(random_bytes(32));
        $session->execute([hash('sha256', $token),bin2hex(random_bytes(32)),$email]);
        $request = Request::create('/', 'DELETE', server:['HTTP_AUTHORIZATION' => 'Bearer '.$token,
            'REQUEST_TIME_FLOAT' => $email === 'member3@example.invalid' ? $at + 0.000001 : $at]);
        $cancel = fn () => appService(RegistrationCancellationController::class)->cancel($request, $id, $members[$email])->getStatusCode();
        assert($cancel() === 204 && $cancel() === 204);
        $expected = array_values(array_unique([$email,'payer@example.invalid']));
        foreach ($expected as $_) {
            assert($delivery->deliverNext());
        }
        assert($cancel() === 204 && !$delivery->deliverNext());
        $expectMail('Запись отменена', $expected);
    }
    $projection->migrate();
    assert($jobs->processNext() && $jobs->processNext() && !$jobs->processNext());
    assert(!$jobs->deliverNext('smtp://smtp:1025'));
    $expectMail('Оплата возвращена', []);
    $db->exec('UPDATE payment_refunds SET available_at=now() WHERE refund_id IS NULL');
    assert($jobs->processNext() && $jobs->processNext() && !$jobs->processNext());
    $shares = $db->prepare('SELECT registration_id,refund_id FROM payment_refunds WHERE payment_id=? ORDER BY registration_id');
    $shares->execute([$payment]);
    $shares = $shares->fetchAll(PDO::FETCH_KEY_PAIR);
    assert(count($shares) === 2 && isset($shares[$members['member1@example.invalid']],$shares[$members['payer@example.invalid']])
        && count(array_unique($shares)) === 2);
    $actual = $state();
    assert($actual['payments'][$payment]['refunded'] === 510 && $actual['payments'][$payment]['amount'] === 765);
    foreach ($shares as $refund) {
        assert($actual['refunds'][$refund]['amount'] === 255);
    }
    foreach ($shares as $_) {
        assert($jobs->deliverNext('smtp://smtp:1025'));
    }
    assert(!$jobs->deliverNext('smtp://smtp:1025'));
    $expectMail('Оплата возвращена', ['payer@example.invalid','payer@example.invalid']);
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
