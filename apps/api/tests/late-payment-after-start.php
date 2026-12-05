<?php

use App\Content\EventProjection;
use App\Registration\FreeRegistration;
use App\Registration\GroupPayment;
use App\Registration\PaidHold;
use GuzzleHttp\Client;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная пустая база, шлюз с дублями, обработчики и assertions.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$projection = new EventProjection($db);
assert($db->query('SELECT count(*) FROM events')->fetchColumn() === 0);
$gateway = new Client(['base_uri'=>getenv('GATEWAY_URL'),'timeout'=>3,'auth'=>['eventhub-shop',getenv('GATEWAY_SECRET')]]);
$get = fn ($path) => json_decode((string)$gateway->get($path)->getBody(), true, flags:JSON_THROW_ON_ERROR);
foreach (['occupied','free'] as $id) {
    $event = ['id'=>$id,'published'=>true,'format'=>'onsite','price'=>'2.50','hallCapacity'=>1,
        'registrationOpensAt'=>'2000-01-01T00:00:00+00:00','startsAt'=>'2100-01-01T00:00:00+00:00'];
    $projection->import([$event]);
    $hold = (new PaidHold($db))->reserve($id,'payer','order',[['name'=>'Участник','email'=>'late@example.invalid','mode'=>'hall']]);
    $payment = (new GroupPayment($db,$gateway))->create($id,$hold);
    $db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',
        expires_at=expires_at-interval '20 minutes' WHERE hold_id=?")->execute([$hold]);
    $db->prepare("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes' WHERE allocation_key=?")->execute([$hold]);
    if ($id === 'occupied') {
        // Начальное состояние из аудита: истёкшее выделение утрачено, другая группа уже подтверждена.
        $db->prepare('DELETE FROM seat_allocations WHERE allocation_key=?')->execute([$hold]);
        $event['price'] = '0';
        $projection->import([$event]);
        $winner = (new FreeRegistration($db))->register($id,'other','winner',[['name'=>'Коллега','email'=>'winner@example.invalid','mode'=>'hall']]);
    }
    $event['startsAt'] = (new DateTimeImmutable('-1 minute'))->format(DATE_ATOM);
    $projection->import([$event]);
    $restart = $id === 'occupied' && ($argv[1] ?? '') === 'restart';
    if ($restart) $gateway->put('/_admin/chaos',['json'=>['timeout_rate'=>1,'timeout_commit_rate'=>1,'hang_seconds'=>12]]);
    $gateway->post("/v1/test/payments/$payment/succeed");
    $read = $db->prepare("SELECT outcome FROM gateway_notifications WHERE payload->'object'->>'id'=?");
    $refund = $db->prepare('SELECT refund_id FROM payment_refunds WHERE payment_id=?');
    $deadline = microtime(true)+($restart ? 90 : 20);
    $checkpoint = false;
    do {
        usleep(200000);
        $read->execute([$payment]);
        $outcomes = $read->fetchAll(PDO::FETCH_COLUMN);
        $refund->execute([$payment]);
        $refunds = $refund->fetchAll(PDO::FETCH_COLUMN);
        if ($restart && !$checkpoint && $refunds === [null]) {
            $external = array_filter($get('/_admin/state')['refunds'], fn ($r) => $r['payment_id'] === $payment);
            if ($external) {
                assert(count($external) === 1 && reset($external)['amount'] === 250);
                $gateway->put('/_admin/chaos',['json'=>['timeout_rate'=>0]]);
                echo "RESTART_REFUNDS\n";
                flush();
                $checkpoint = true;
            }
        }
        $copies = array_values(array_filter($get('/_admin/deliveries'), fn ($d) => $d['object_id'] === $payment && $d['status'] === 204));
    } while ((count($copies)<2 || empty($outcomes[0]) || ($id === 'occupied' && empty($refunds[0]))) && microtime(true)<$deadline);
    assert(!$restart || $checkpoint);
    $labels = array_column($copies,'copy');
    sort($labels);
    assert($labels === ['duplicate','original'] && count(array_unique(array_column($copies,'event_id'))) === 1);
    assert($outcomes === [$id === 'occupied' ? 'refund_required_insufficient' : 'deferred_recovery']);
    $state = $get('/_admin/state');
    $actual = array_filter($state['refunds'], fn ($r) => $r['payment_id'] === $payment);
    $registrations = $db->prepare('SELECT count(*) FROM registration_groups WHERE paid_hold_id=?');
    $registrations->execute([$hold]);
    assert($registrations->fetchColumn() === 0);
    if ($id === 'occupied') {
        assert(count($actual) === 1 && $refunds === array_keys($actual));
        assert(reset($actual)['amount'] === 250 && $state['payments'][$payment]['refunded'] === 250);
        $seat = $db->prepare('SELECT s.participant FROM seat_allocations s JOIN registrations r
            ON r.group_id::text=s.allocation_key AND r.email=s.participant WHERE s.event_id=? AND r.group_id=?
            AND s.expires_at IS NULL AND r.cancelled_at IS NULL');
        $seat->execute([$id,$winner]);
        assert($seat->fetchAll(PDO::FETCH_COLUMN) === ['winner@example.invalid']);
    } else {
        assert(!$refunds && !$actual && $state['payments'][$payment]['refunded'] === 0);
        $pending = $db->prepare('SELECT captured_at IS NULL FROM paid_payment_attempts WHERE hold_id=?');
        $pending->execute([$hold]);
        assert($pending->fetchColumn());
    }
    printf("%s: %s, HTTP 204 x 2, возвратов: %d\n",$id,$outcomes[0],count($actual));
}
