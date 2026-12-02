<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Account\AccountEventsController;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;
use App\Registration\RegistrationCancellationController;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) throw new RuntimeException('Нужен -d zend.assertions=1');

$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'paid_cancel_guard_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $projection->import(EventBatch::parse(json_encode([[
        'id' => 'paid', 'published' => true, 'title' => 'Платное', 'city' => 'Москва',
        'venue' => 'Зал', 'description' => 'Описание', 'timezone' => 'Europe/Moscow',
        'program' => [], 'speakers' => [], 'startsAt' => '2100-01-01T12:00:00+03:00',
        'registrationOpensAt' => '2000-01-01T12:00:00+03:00', 'price' => '2.50',
        'format' => 'onsite', 'hallCapacity' => 1,
    ]], JSON_THROW_ON_ERROR)));
    $payer = $db->query("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('payer@example.invalid','-',now()) RETURNING id")->fetchColumn();
    $hold = (new PaidHold($db))->reserve('paid', (string) $payer, 'guard', [
        ['name' => 'Участник', 'email' => 'member@example.invalid', 'mode' => 'hall'],
    ]);
    assert((new PaidHold($db))->beginPayment('paid', $hold));
    $db->beginTransaction();
    $payment = $db->query('SELECT gen_random_uuid()')->fetchColumn();
    $outcome = (new PaymentNotifications($db))->applyStatus('payment.succeeded', [
        'id' => $payment, 'metadata' => ['order_id' => $hold],
        'amount' => ['value' => '2.50', 'currency' => 'RUB'],
        'status' => 'succeeded', 'paid' => true,
        'captured_at' => (new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP'),
    ]);
    $db->commit();
    if ($outcome !== 'confirmed') throw new RuntimeException("Ожидалось подтверждение, получено: $outcome");
    $registration = $db->query("SELECT id FROM registrations WHERE group_id='$hold'")->fetchColumn();
    assert(is_string($registration) && $registration !== '');
    $token = bin2hex(random_bytes(32));
    $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
        VALUES (?, 'token', ?, now() + interval '15 minutes', ?)")
        ->execute([$payer, hash('sha256', $token), bin2hex(random_bytes(32))]);
    $request = Request::create('/', 'DELETE', server: [
        'HTTP_AUTHORIZATION' => 'Bearer '.$token,
        'REQUEST_TIME_FLOAT' => time(),
    ]);
    $read = Request::create('/', 'GET', server: ['HTTP_AUTHORIZATION' => 'Bearer '.$token]);
    $detail = json_decode((new AccountEventsController())->read($read, 'paid')->getContent(), true, flags: JSON_THROW_ON_ERROR);
    assert($detail['payments'] === [['groupId' => $hold, 'status' => 'confirmed']]);
    assert($detail['registrations'] === [] && !$detail['isParticipant']);
    $reply = (new RegistrationCancellationController())->cancel($request, 'paid', $registration);
    assert($reply->getStatusCode() === 404);
    assert($db->query("SELECT cancelled_at IS NULL FROM registrations WHERE id='$registration'")->fetchColumn());
    assert((new App\Seats\SeatInventory($db))->availability('paid')['remaining'] === 0);
    echo "Платная запись не отменяется бесплатным endpoint.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
