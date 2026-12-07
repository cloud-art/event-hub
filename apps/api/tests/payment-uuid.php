<?php

use App\Content\EventProjection;
use App\Registration\{GatewayWebhook,GroupPayment,PaidHold,PaymentNotifications,PaymentReconciliation};
use GuzzleHttp\Client;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\Psr7\Response;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная тестовая база и включённые assertions.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'payment_uuid_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    putenv("PGOPTIONS=-c search_path=$schema -c statement_timeout=5000");
    putenv('GATEWAY_SECRET=uuid-test');
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $projection->import([['id' => 'uuid','published' => true,'format' => 'onsite','price' => '2.50','hallCapacity' => 1,
        'registrationOpensAt' => '2000-01-01T00:00:00Z','startsAt' => '2100-01-01T00:00:00Z']]);
    $hold = (new PaidHold($db))->reserve('uuid', '1', 'order', [['name' => 'Участник','email' => 'a@example.invalid','mode' => 'hall']]);
    $payment = 'aaaaaaaa-abcd-4321-8888-abcdef123456';
    $other = 'bbbbbbbb-abcd-4321-8888-abcdef123456';
    $paid = ['id' => strtoupper($payment),'metadata' => ['order_id' => strtoupper($hold)],'status' => 'succeeded','paid' => true,
        'captured_at' => (new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP'),'amount' => ['value' => '2.50','currency' => 'RUB']];
    $reply = static fn ($body) => new Response(200, [], json_encode($body, JSON_THROW_ON_ERROR));
    $gateway = new Client(['handler' => new MockHandler([$reply($paid)])]);
    assert((new GroupPayment($db, $gateway))->create('uuid', $hold) === $payment);
    $eventId = 'cccccccc-abcd-4321-8888-abcdef123456';
    $event = ['id' => strtoupper($eventId),'type' => 'notification','event' => 'payment.succeeded','object' => $paid];
    $receive = static function ($payload, $header) {
        $raw = json_encode($payload, JSON_THROW_ON_ERROR);
        $request = Request::create('/', 'POST', server:['HTTP_X_GATEWAY_EVENT_ID' => $header,
            'HTTP_X_GATEWAY_SIGNATURE' => 'sha256='.hash_hmac('sha256', $raw, 'uuid-test')], content:$raw);
        return (new GatewayWebhook(new \App\Infrastructure\Database\ConnectionFactory(), new \App\Registration\GatewayConfig()))->receive($request)->getStatusCode();
    };
    assert($receive($event, $other) === 400);
    assert($receive($event, $eventId) === 204);
    $repeat = $event;
    $repeat['id'] = $eventId;
    $repeat['object']['metadata']['order_id'] = $hold;
    $repeat['object']['id'] = $payment;
    assert($receive($repeat, $eventId) === 204);
    $repeat['object']['id'] = $other;
    assert($receive($repeat, $eventId) === 409);
    $repeat['object']['id'] = $payment;
    $repeat['object']['amount']['value'] = '2.51';
    assert($receive($repeat, $eventId) === 409);
    $worker = new PaymentNotifications($db);
    assert($worker->processNext() && !$worker->processNext());
    assert($db->query('SELECT outcome FROM gateway_notifications')->fetchColumn() === 'confirmed');
    $db->beginTransaction();
    assert($worker->applyStatus('payment.succeeded', ['id' => $other] + $paid) === 'payment_conflict');
    $db->rollBack();
    // На второй брони проверяем тот же контракт для GET без помощи webhook.
    $projection->import([['id' => 'get','published' => true,'format' => 'onsite','price' => '2.50','hallCapacity' => 1,
        'registrationOpensAt' => '2000-01-01T00:00:00Z','startsAt' => '2100-01-01T00:00:00Z']]);
    $holds = new PaidHold($db);
    $second = $holds->reserve('get', '1', 'get', [['name' => 'Участник','email' => 'b@example.invalid','mode' => 'hall']]);
    assert($holds->beginPayment('get', $second));
    $paid['id'] = strtoupper($other);
    $paid['metadata']['order_id'] = strtoupper($second);
    $paid['captured_at'] = (new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP');
    $get = new PaymentReconciliation($db, new Client(['handler' => new MockHandler([$reply(['id' => $payment] + $paid),$reply($paid)])]));
    $due = $db->prepare('UPDATE paid_payment_attempts SET gateway_payment_id=?,reconcile_after=now() WHERE hold_id=?');
    foreach ([null,'confirmed'] as $expected) {
        $due->execute([$other,$second]);
        assert($get->processNext());
        $result = $db->prepare('SELECT reconcile_outcome FROM paid_payment_attempts WHERE hold_id=?');
        $result->execute([$second]);
        assert($result->fetchColumn() === $expected);
    }
    assert($db->query('SELECT count(*) FROM registrations')->fetchColumn() === 2);
    echo "UUID: создание платежа, подписанное уведомление, повтор, конфликт и сверка проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
