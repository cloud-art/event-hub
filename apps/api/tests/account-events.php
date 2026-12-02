<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Kernel;
use App\Registration\FreeRegistration;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) throw new RuntimeException('Нужен -d zend.assertions=1');
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'account_events_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    putenv('ACCOUNT_WEB_ORIGIN=https://web.example.invalid');
    $projection = new EventProjection($db);
    $projection->migrate();
    $batch = EventBatch::parse(json_encode([[
        'id' => 'lesson', 'published' => true, 'title' => 'Встреча', 'city' => 'Москва', 'venue' => 'Зал',
        'description' => 'Обсуждение', 'timezone' => 'Europe/Moscow', 'program' => [], 'speakers' => [],
        'startsAt' => '2100-01-01T12:00:00+03:00', 'registrationOpensAt' => '2000-01-01T12:00:00+03:00',
        'price' => '0', 'format' => 'online', 'streamUrl' => 'https://example.invalid/secret',
    ]], JSON_THROW_ON_ERROR));
    $projection->import($batch);
    $kernel = new Kernel('test', false);
    $origin = ['HTTP_ORIGIN' => getenv('ACCOUNT_WEB_ORIGIN')];
    $call = static fn ($path, $method = 'GET', $headers = [], $jar = [], $body = []) =>
        $kernel->handle(Request::create('/api/v1/'.$path, $method, cookies: $jar,
            server: $headers + ['CONTENT_TYPE' => 'application/json'], content: json_encode($body)));
    $create = function ($email) use ($call, $db) {
        $creds = ['email' => $email, 'password' => 'тестовый пароль'];
        assert($call('accounts', 'POST', body: $creds)->getStatusCode() === 202);
        $token = $db->prepare('SELECT pending_token FROM accounts WHERE email=?');
        $token->execute([$email]);
        assert($call('accounts/confirm-email', 'POST', body: ['token' => $token->fetchColumn()])->getStatusCode() === 204);
        return $creds;
    };
    $bearer = function ($creds) use ($call) {
        $reply = $call('sessions/token', 'POST', body: $creds);
        assert($reply->getStatusCode() === 200);
        return ['HTTP_AUTHORIZATION' => 'Bearer '.json_decode($reply->getContent(), true)['access_token']];
    };
    $list = 'me/events';
    $detail = "$list/lesson";
    $read = function ($path, $headers, $status = 200, $jar = []) use ($call) {
        $reply = $call($path, headers: $headers, jar: $jar);
        assert($reply->getStatusCode() === $status);
        assert($reply->headers->hasCacheControlDirective('private') && $reply->headers->hasCacheControlDirective('no-store'));
        return json_decode($reply->getContent(), true, flags: JSON_THROW_ON_ERROR);
    };
    $owner = $bearer($create('owner@example.invalid'));
    $access = 'events/lesson/registration-access';
    assert($read($access, [], 401) === ['error' => 'authentication_required']);
    assert($read($access, $owner, 403) === ['available' => false]);
    $ownerId = (string) $db->query('SELECT id FROM accounts')->fetchColumn();
    $register = new FreeRegistration($db);
    $register->register('lesson', $ownerId, 'first', [
        ['name' => 'Коллега', 'email' => 'Colleague@EXAMPLE.INVALID', 'mode' => 'online'],
        ['name' => 'Другой', 'email' => 'another@example.invalid', 'mode' => 'online'],
    ]);
    $account = $create('Colleague@example.invalid');
    $cookie = $call('sessions/browser', 'POST', $origin, body: $account)->headers->getCookies()[0];
    $jar = [$cookie->getName() => $cookie->getValue()];
    $stranger = $bearer($create('colleague@example.invalid'));
    assert($read($list, $stranger) === ['events' => []]);
    assert($read($detail, $stranger, 404) === $read("$list/missing", $stranger, 404));
    $read($list, [], 401);
    $read($detail, [], 403, $jar);
    $preflight = $call($list, 'OPTIONS', $origin);
    assert($preflight->getStatusCode() === 204 && $preflight->headers->get('Access-Control-Allow-Origin') === $origin['HTTP_ORIGIN']);
    foreach ([true, false] as $published) {
        $batch['lesson']['published'] = $published;
        $projection->import($batch);
        $summary = $read($list, $origin, jar: $jar)['events'];
        assert(count($summary) === 1 && $summary[0]['id'] === 'lesson' && !isset($summary[0]['streamUrl']));
        $personal = $read($detail, $origin, jar: $jar);
        assert($personal['streamUrl'] === $batch['lesson']['streamUrl'] && $personal['isParticipant'] && !$personal['isBooker']);
        $expected = ['id','title','startsAt','timezone','city','format','venue','description','program','speakers',
            'isBooker','isParticipant','streamUrl','registrations'];
        assert(!array_diff_key($personal, array_flip($expected)) && count($personal) === count($expected));
        $booked = $read($detail, $owner);
        assert(!isset($booked['streamUrl']) && !$booked['isParticipant'] && $booked['isBooker']);
    }
    $batch['lesson']['published'] = true;
    $projection->import($batch);
    $register->register('lesson', $ownerId, 'self', [['name' => 'Заказчик', 'email' => 'owner@example.invalid', 'mode' => 'online']]);
    $both = $read($list, $owner)['events'];
    assert(count($both) === 1 && $both[0]['isParticipant'] && $both[0]['isBooker']);
    $batch['lesson']['published'] = false;
    $projection->import($batch);
    $ids = array_column($read($detail, $owner)['registrations'], 'id', 'email');
    $mine = $read($detail, $origin, jar: $jar)['registrations'];
    assert(count($mine) === 1 && $mine[0]['id'] === $ids['Colleague@EXAMPLE.INVALID']);
    $edge = strtotime($batch['lesson']['startsAt']) - 1800;
    $cancel = fn ($id, $headers, $at, $cookies = []) => $call("$detail/registrations/$id", 'DELETE',
        $headers + ['REQUEST_TIME_FLOAT' => $at], $cookies)->getStatusCode();
    $id = $mine[0]['id'];
    assert($cancel($id, [], $edge) === 401);
    assert($cancel($id, $stranger, $edge) === 404);
    assert($cancel($ids['another@example.invalid'], $origin, $edge, $jar) === 404);
    assert($cancel($id, $origin, $edge + 0.000001, $jar) === 409);
    assert($cancel($id, $origin, $edge, $jar) === 204);
    $read($detail, $origin, 404, $jar);
    assert($cancel($ids['another@example.invalid'], $owner, $edge) === 204);
    assert(count($read($detail, $owner)['registrations']) === 1);
    assert((int) $db->query('SELECT count(*) FROM seat_allocations')->fetchColumn() === 1);
    assert((int) $db->query("SELECT count(*) FROM registration_confirmations WHERE delivery_key='confirmation'")->fetchColumn() === 1);
    $batch['lesson']['published'] = true;
    $projection->import($batch);
    $register->register('lesson', $ownerId, 'again', [['name' => 'Коллега', 'email' => 'Colleague@example.invalid', 'mode' => 'online']]);
    assert($cancel($id, $origin, $edge + 1, $jar) === 204);
    assert((int) $db->query('SELECT count(*) FROM seat_allocations')->fetchColumn() === 2);
    assert($cancel($ids['owner@example.invalid'], $owner, $edge) === 204);
    $recipients = $db->prepare("SELECT delivery_key FROM registration_confirmations WHERE registration_id=?
        AND delivery_key <> 'confirmation' ORDER BY delivery_key");
    foreach ([
        $id => ['Colleague@EXAMPLE.INVALID', 'owner@example.invalid'],
        $ids['another@example.invalid'] => ['another@example.invalid', 'owner@example.invalid'],
        $ids['owner@example.invalid'] => ['owner@example.invalid'],
    ] as $registration => $expectedRecipients) {
        $recipients->execute([$registration]);
        assert($recipients->fetchAll(PDO::FETCH_COLUMN) === $expectedRecipients);
    }
    $paid = array_replace($batch['lesson'], ['id'=>'paid','price'=>'2.50','published'=>true]);
    $projection->import([$paid]);
    $holds = new \App\Registration\PaidHold($db);
    $hold = $holds->reserve('paid',$ownerId,'order',[['name'=>'Коллега','email'=>$account['email'],'mode'=>'online']]);
    assert($holds->beginPayment('paid',$hold));
    $statuses = fn ($event) => array_column($event['payments'],'status','groupId');
    $state = fn () => $read("$list/paid",$owner);
    assert($statuses($state()) === [$hold=>'checking']);
    $summary = array_column($read($list,$owner)['events'],null,'id');
    assert($statuses($summary['paid']) === [$hold=>'checking']);
    assert(!$state()['isParticipant'] && !isset($state()['streamUrl']) && $state()['registrations'] === []);
    $read("$list/paid",$origin,404,$jar);
    $worker = new \App\Registration\PaymentNotifications($db);
    $apply = function ($hold, $amount = '2.50') use ($db,$worker) {
        $object = ['id'=>$db->query('SELECT gen_random_uuid()')->fetchColumn(),'metadata'=>['order_id'=>$hold],
            'amount'=>['value'=>$amount,'currency'=>'RUB'],'status'=>'succeeded','paid'=>true,
            'captured_at'=>(new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP')];
        $db->beginTransaction();
        $result = $worker->applyStatus('payment.succeeded',$object);
        $db->commit();
        return $result;
    };
    assert($apply($hold) === 'confirmed' && $statuses($state()) === [$hold=>'confirmed']);
    $colleague = $read("$list/paid",$origin,jar:$jar);
    assert(isset($colleague['streamUrl']) && !isset($colleague['payments']));
    $second = $holds->reserve('paid',$ownerId,'second',[['name'=>'Другой','email'=>'second@example.invalid','mode'=>'online']]);
    assert($holds->beginPayment('paid',$second));
    $db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes' WHERE hold_id=?")->execute([$second]);
    $db->prepare('DELETE FROM seat_allocations WHERE allocation_key=?')->execute([$second]);
    $holds->reserve('paid','other','replacement',[['name'=>'Другой','email'=>'second@example.invalid','mode'=>'online']]);
    assert($apply($second) === 'refund_required_duplicate');
    assert($statuses($state()) === [$second=>'refunding',$hold=>'confirmed']);
    $db->exec('UPDATE payment_refunds SET refund_id=gen_random_uuid()');
    assert($statuses($state()) === [$second=>'refunded',$hold=>'confirmed']);
    assert(!isset($read("$list/paid",$origin,jar:$jar)['payments']));
    $read("$list/paid",$stranger,404);
    // Существующая сессия не даёт доступ без актуального подтверждения адреса.
    $db->exec("UPDATE accounts SET verified_at=NULL WHERE email='Colleague@example.invalid'");
    $read($detail, $origin, 401, $jar);
    assert($call('sessions/token', 'DELETE', $owner)->getStatusCode() === 204);
    $read($detail, $owner, 401);
    echo "Личный список, детали и разграничение доступа проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
