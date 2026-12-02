<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\GroupPayment;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;
use App\Registration\PaymentRefunds;
use GuzzleHttp\Client;

require dirname(__DIR__).'/vendor/autoload.php';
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
    $batch[$id] = array_replace($batch[$id], ['format'=>'onsite','price'=>'2.55','hallCapacity'=>2,
        'registrationOpensAt'=>'2000-01-01T12:00:00+03:00','startsAt'=>'2100-01-01T12:00:00+03:00']);
    $projection->import($batch);
    $payer = $db->query("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('payer@example.invalid','-',now()) RETURNING id")->fetchColumn();
    $hold = (new PaidHold($db))->reserve($id, (string)$payer, 'order', array_map(fn ($n) =>
        ['name'=>"Участник $n",'email'=>"u$n@example.invalid",'mode'=>'hall'], [1,2]));
    $gateway = new Client(['base_uri'=>'http://gateway:8080','auth'=>['eventhub-shop',getenv('GATEWAY_SECRET')],'timeout'=>4]);
    $payments = new GroupPayment($db, $gateway);
    try { $payments->create($id, $hold); } catch (DomainException $e) { assert($e->getMessage() === 'payment_result_unknown'); }
    $payment = $payments->create($id, $hold);
    $db->exec("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes'");
    $db->exec("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes'");
    $batch[$id]['hallCapacity'] = 1;
    $projection->import($batch);
    $object = json_decode((string)$gateway->post("/v1/test/payments/$payment/succeed")->getBody(),true,flags:JSON_THROW_ON_ERROR);
    $enqueue = $db->prepare('INSERT INTO gateway_notifications(event_id,payload) VALUES(gen_random_uuid(),?::jsonb)');
    $worker = new PaymentNotifications($db);
    foreach ([1,2] as $_) {
        $enqueue->execute([json_encode(['event'=>'payment.succeeded','object'=>$object], JSON_THROW_ON_ERROR)]);
        assert($worker->processNext());
    }
    assert($db->query('SELECT count(*) FROM payment_refunds')->fetchColumn() === 1);
    $jobs = new PaymentRefunds($db,$gateway);
    assert($jobs->processNext());
    assert($db->query('SELECT refund_id IS NULL FROM payment_refunds')->fetchColumn());
    $mail = new Client(['base_uri'=>'http://smtp:8025','timeout'=>3]);
    $messages = fn () => json_decode((string)$mail->get('/api/v1/messages')->getBody(), true, flags:JSON_THROW_ON_ERROR);
    assert($messages()['total'] === 0);
    $state = fn () => json_decode((string)$gateway->get('/_admin/state')->getBody(), true, flags:JSON_THROW_ON_ERROR);
    $first = $state()['refunds'];
    assert(count($first) === 1 && reset($first)['amount'] === 510);
    $db->exec('UPDATE payment_refunds SET available_at=now()');
    $jobs = new PaymentRefunds($db,$gateway);
    assert($jobs->processNext() && !$jobs->processNext());
    assert($db->query('SELECT refund_id FROM payment_refunds')->fetchColumn() === array_key_first($first));
    assert($first === $state()['refunds']);
    assert($jobs->deliverNext('smtp://smtp:1025') && !$jobs->deliverNext('smtp://smtp:1025'));
    $inbox = $messages();
    assert($inbox['total'] === 1 && $inbox['messages'][0]['Subject'] === 'Оплата возвращена');
    assert(array_column($inbox['messages'][0]['To'],'Address') === ['payer@example.invalid']);

} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
