<?php

use App\Content\EventProjection;
use App\Registration\HoldWithdrawalController;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;
use App\Registration\RegistrationCancellationController;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
require __DIR__.'/fixtures/app-service.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    exit(2);
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'hold_consent_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    $files = glob(dirname(__DIR__).'/migrations/*.sql');
    foreach ($files as $file) {
        if ((int)basename($file) <= 47) {
            $db->exec(file_get_contents($file));
        }
    }
    $owner = $db->query("INSERT INTO accounts(email,password_hash,verified_at)
        VALUES('owner@example.invalid','-',now()) RETURNING id")->fetchColumn();
    $token = bin2hex(random_bytes(32));
    $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
        VALUES(?,'token',?,now()+interval '1 hour','unused')")->execute([$owner,hash('sha256', $token)]);
    $event = ['id' => 'paid','published' => true,'format' => 'online','price' => '2.50',
        'registrationOpensAt' => '2000-01-01T00:00:00+00:00','startsAt' => '2100-01-01T00:00:00+00:00'];
    $projection = new EventProjection($db);
    $projection->import([$event]);
    $holds = new PaidHold($db);
    $hold = $holds->reserve('paid', (string)$owner, 'legacy', array_map(fn ($n) =>
        ['name' => 'Участник','email' => "member$n@example.invalid",'mode' => 'online'], [1,2]));
    assert($holds->beginPayment('paid', $hold));
    $holds->authorizeSend('paid', $hold);
    $at = time() + 10;
    $db->prepare('UPDATE paid_hold_requests SET withdrawal_requested_at=to_timestamp(?), withdrawal_event_start=? WHERE hold_id=?')
        ->execute([$at,$event['startsAt'],$hold]);
    foreach ($files as $file) {
        if ((int)basename($file) > 47) {
            $db->exec(file_get_contents($file));
        }
    }
    $unchanged = $db->prepare('SELECT accepted_paid_outcome IS NULL AND withdrawal_requested_at=to_timestamp(?)
        AND withdrawal_event_start=? FROM paid_hold_requests WHERE hold_id=?');
    $checkIntent = function () use ($unchanged, $at, $event, $hold) {
        $unchanged->execute([$at,$event['startsAt'],$hold]);
        // pdo_pgsql возвращает boolean, а PHPDoc fetchColumn() его не описывает; утверждение прежнее.
        // @phpstan-ignore identical.alwaysFalse, function.impossibleType
        assert($unchanged->fetchColumn() === true);
    };
    $checkIntent();
    $request = fn ($query = '') => Request::create(
        '/'.$query,
        'DELETE',
        server: ['HTTP_AUTHORIZATION' => "Bearer $token",'REQUEST_TIME_FLOAT' => $at + 120]
    );
    $withdraw = appService(HoldWithdrawalController::class);
    assert($withdraw->withdraw($request('?acceptedPaidOutcome=cancel_full_refund'), 'paid', $hold)->getStatusCode() === 202);
    $checkIntent();
    $object = ['id' => $db->query('SELECT gen_random_uuid()')->fetchColumn(),'metadata' => ['order_id' => $hold],
        'status' => 'succeeded','paid' => true,'amount' => ['value' => '5.00','currency' => 'RUB'],
        'captured_at' => date(DATE_ATOM, $at - 1)];
    $db->beginTransaction();
    $worker = new PaymentNotifications($db);
    assert($worker->applyStatus('payment.succeeded', $object) === 'confirmed');
    assert($worker->applyStatus('payment.succeeded', $object) === 'already_processed');
    $db->commit();
    $projection->import([array_replace($event, ['startsAt' => date(DATE_ATOM, $at + 7200)])]);
    foreach (['','?acceptedPaidOutcome=cancel_no_refund'] as $query) {
        $response = $withdraw->withdraw($request($query), 'paid', $hold);
        assert($response->getStatusCode() === 409 && json_decode($response->getContent(), true) === ['error' => 'already_paid']);
    }
    $checkIntent();
    $places = fn () => $db->query('SELECT count(*) FROM seat_allocations WHERE expires_at IS NULL')->fetchColumn();
    $active = fn () => $db->query('SELECT id FROM registrations WHERE cancelled_at IS NULL ORDER BY id')->fetchAll(PDO::FETCH_COLUMN);
    $ids = $active();
    assert(count($ids) === 2 && $places() === 2);
    assert(appService(RegistrationCancellationController::class)->cancel($request(), 'paid', $ids[0])->getStatusCode() === 204);
    assert($active() === [$ids[1]] && $places() === 1);
    assert($db->query('SELECT count(*) FROM payment_refunds')->fetchColumn() === 0);
    $checkIntent();
    echo "Переход с 047, задержанное уведомление и отдельная отмена места проверены.\n";
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
