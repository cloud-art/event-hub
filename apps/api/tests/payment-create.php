<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\GroupPayment;
use App\Registration\PaidHold;
use GuzzleHttp\Client;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
// Отдельный двойник с timeout_rate=timeout_commit_rate=1. Его состояние не сбрасываем.
$gateway = new Client(['base_uri' => 'http://gateway:8080', 'auth' => ['eventhub-shop', getenv('GATEWAY_SECRET')]]);
$state = fn () => json_decode((string) $gateway->get('/_admin/state', ['timeout' => 3])->getBody(), true, flags: JSON_THROW_ON_ERROR);
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'payment_create_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $batch = EventBatch::parse(file_get_contents('http://export:8090/events'));
    $event = 'print-studio';
    $batch[$event] = array_replace($batch[$event], ['price' => '250.55', 'format' => 'onsite', 'hallCapacity' => 2,
        'registrationOpensAt' => '2000-01-01T12:00:00+03:00', 'startsAt' => '2100-01-01T12:00:00+03:00']);
    $projection->import($batch);
    $hold = (new PaidHold($db))->reserve($event, 'owner', 'order', array_map(fn ($i) =>
        ['name' => "Участник $i", 'email' => "u$i@example.invalid", 'mode' => 'hall'], [1,2]));
    $before = count($state()['payments']);
    $expires = $db->query('SELECT expires_at FROM paid_hold_requests')->fetchColumn();
    $service = new GroupPayment($db, $gateway);
    try {
        $service->create($event, $hold);
        throw new RuntimeException('Ожидался таймаут после создания платежа.');
    } catch (DomainException $error) {
        assert($error->getMessage() === 'payment_result_unknown');
        assert($error->getPrevious() instanceof \GuzzleHttp\Exception\TransferException);
    }
    $saved = $state();
    assert(count($saved['payments']) === $before + 1);
    $payments = array_filter($saved['payments'], fn ($p) => $p['metadata']['order_id'] === $hold);
    assert(count($payments) === 1);
    $payment = reset($payments);
    assert($payment['amount'] === 50110 && $payment['status'] === 'pending');
    $raw = $db->query('SELECT request_body FROM paid_payment_attempts')->fetchColumn();
    assert($saved['idempotency']['payments:'.$hold]['hash'] === hash('sha256', $raw));
    assert($db->query('SELECT gateway_payment_id IS NULL AND nonpayment_confirmed_at IS NULL FROM paid_payment_attempts')->fetchColumn());
    $batch[$event]['price'] = '900';
    $projection->import($batch);
    $restart = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
    $restart->exec("SET search_path TO $schema");
    $service = new GroupPayment($restart, $gateway);
    assert($service->create($event, $hold) === $payment['id']);
    assert($service->create($event, $hold) === $payment['id']);
    assert($db->query('SELECT gateway_payment_id FROM paid_payment_attempts')->fetchColumn() === $payment['id']);
    assert(count($state()['payments']) === $before + 1);
    assert($db->query('SELECT expires_at FROM paid_hold_requests')->fetchColumn() === $expires);
    assert($db->query('SELECT count(*) FROM seat_allocations WHERE expires_at IS NOT NULL')->fetchColumn() === 2);
    assert($db->query('SELECT count(*) FROM registrations')->fetchColumn() === 0);
    echo "Таймаут после фиксации, повтор из новой сессии БД: один платёж 501,10 руб., без подтверждения участия.\n";
    $holds = new PaidHold($db);
    $rows = fn (array $emails) => array_map(fn ($email) =>
        ['name' => 'Коллега','email' => $email,'mode' => 'hall'], $emails);
    $snapshot = fn () => [
        $db->query('SELECT * FROM seat_allocations ORDER BY participant')->fetchAll(PDO::FETCH_ASSOC),
        $db->query('SELECT hold_id FROM paid_hold_requests WHERE hold_id IS NOT NULL ORDER BY hold_id')->fetchAll(PDO::FETCH_COLUMN),
        $db->query('SELECT hold_id FROM paid_payment_attempts ORDER BY hold_id')->fetchAll(PDO::FETCH_COLUMN),
        $db->query('SELECT count(*) FROM registration_groups')->fetchColumn(),
        $db->query('SELECT count(*) FROM registrations')->fetchColumn(),
        $db->query('SELECT count(*) FROM registration_confirmations')->fetchColumn(),
        $state()['payments'],
    ];
    $refusal = $db->prepare("SELECT reason FROM paid_hold_requests WHERE event_id=? AND booker_id='owner' AND command_key=? AND hold_id IS NULL");
    foreach (['insufficient','duplicate','group_limit'] as $reason) {
        $batch[$event]['hallCapacity'] = $reason === 'insufficient' ? 3 : 20;
        $projection->import($batch);
        if ($reason === 'group_limit') {
            $holds->reserve($event, 'owner', 'seven', $rows(array_map(fn ($i) => "extra$i@example.invalid", range(1, 7))));
        }
        $people = $rows(['new@example.invalid', $reason === 'duplicate' ? 'U1@example.invalid' : 'fresh@example.invalid']);
        $beforeRefusal = $snapshot();
        for ($i = 0; $i < 2; ++$i) {
            try {
                $service->create($event, $holds->reserve($event, 'owner', $reason, $people));
                throw new RuntimeException("Ожидался отказ $reason.");
            } catch (DomainException $error) {
                assert($error->getMessage() === $reason);
            }
            $refusal->execute([$event,$reason]);
            assert($refusal->fetchAll(PDO::FETCH_COLUMN) === [$reason]);
            assert($snapshot() === $beforeRefusal);
        }
        echo "$reason: отказ и повтор без новых мест, записей, писем и платежей.\n";
    }
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
