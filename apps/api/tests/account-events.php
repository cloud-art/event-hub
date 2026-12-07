<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Kernel;
use App\Registration\FreeRegistration;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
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
        'translations' => ['en' => ['title' => 'Meeting']],
    ]], JSON_THROW_ON_ERROR));
    $projection->import($batch);
    $kernel = new Kernel('test', false);
    $origin = ['HTTP_ORIGIN' => getenv('ACCOUNT_WEB_ORIGIN')];
    $call = static fn ($path, $method = 'GET', $headers = [], $jar = [], $body = []) =>
        $kernel->handle(Request::create(
            '/api/v1/'.$path,
            $method,
            cookies: $jar,
            server: $headers + ['CONTENT_TYPE' => 'application/json'],
            content: json_encode($body)
        ));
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
        ['name' => 'Коллега', 'email' => 'COLLEAGUE@EXAMPLE.INVALID', 'mode' => 'online'],
        ['name' => 'Другой', 'email' => 'another@example.invalid', 'mode' => 'online'],
    ]);
    $account = $create('Colleague@example.invalid');
    $cookie = $call('sessions/browser', 'POST', $origin, body: $account)->headers->getCookies()[0];
    $jar = [$cookie->getName() => $cookie->getValue()];
    $stranger = $bearer($create('colleague@example.invalid'));
    $collisionAudit = file_get_contents(dirname(__DIR__).'/bin/audit-account-collisions.sql');
    assert(array_map('intval', $db->query($collisionAudit)->fetch(PDO::FETCH_ASSOC)) === [
        'collision_groups' => 1, 'affected_accounts' => 2,
    ]);
    $en = ['HTTP_ACCEPT_LANGUAGE' => 'en'];
    $personalEn = $read($detail, $owner + $en);
    assert($personalEn['title'] === 'Meeting' && $personalEn['venue'] === 'Зал' && in_array('venue', $personalEn['fallbackFields'], true));
    assert(!isset($personalEn['streamUrl']) && $read($detail, $stranger + $en, 404) === ['error' => 'not_found']);
    $db->prepare("INSERT INTO staff_roles VALUES (?,'organizer')")->execute([$ownerId]);
    $db->prepare("INSERT INTO organizer_assignments VALUES ('lesson',?)")->execute([$ownerId]);
    $db->exec('UPDATE organizer_source SET checked_at=now()');
    $staffEn = $read('organizer/events', $owner + $en)['events'][0];
    assert($staffEn['title'] === 'Meeting' && $staffEn['summary']['venue'] === 'Зал' && in_array('venue', $staffEn['fallbackFields'], true));
    $read('organizer/events', $stranger + $en, 403);
    assert($read($list, $stranger) === ['events' => [],'historyEvents' => []]);
    assert($read('me/navigation', $owner)['identity'] === ['email' => 'owner@example.invalid']);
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
        assert($summary[0]['invitationSource'] === 'owner@example.invalid');
        assert($summary[0]['freeParticipation'] === true);
        assert($personal['streamUrl'] === $batch['lesson']['streamUrl'] && $personal['isParticipant'] && !$personal['isBooker']);
        $expected = ['id','title','startsAt','timezone','city','format','venue','description','program','speakers',
            'isBooker','isParticipant','streamUrl','registrations','history','cancellableOwnSeatId'];
        if (array_key_exists('theme', $batch['lesson'])) {
            $expected[] = 'theme';
        }
        assert(!array_diff_key($personal, array_flip($expected)) && count($personal) === count($expected));
        $booked = $read($detail, $owner);
        assert(!isset($booked['streamUrl']) && !$booked['isParticipant'] && $booked['isBooker']);
    }
    $batch['lesson']['published'] = true;
    $projection->import($batch);
    $register->register('lesson', $ownerId, 'self', [['name' => 'Заказчик', 'email' => 'owner@example.invalid', 'mode' => 'online']]);
    $both = $read($list, $owner)['events'];
    assert(count($both) === 1 && $both[0]['isParticipant'] && $both[0]['isBooker']);
    assert(!isset($both[0]['invitationSource']));
    $batch['lesson']['published'] = false;
    $projection->import($batch);
    $ids = array_column($read($detail, $owner)['registrations'], 'id', 'email');
    $mine = $read($detail, $origin, jar: $jar)['registrations'];
    assert(count($mine) === 1 && $mine[0]['id'] === $ids['COLLEAGUE@EXAMPLE.INVALID']);
    $edge = strtotime($batch['lesson']['startsAt']) - 1800;
    $cancel = fn ($id, $headers, $at, $cookies = []) => $call(
        "$detail/registrations/$id",
        'DELETE',
        $headers + ['REQUEST_TIME_FLOAT' => $at],
        $cookies
    )->getStatusCode();
    $id = $mine[0]['id'];
    assert($cancel($id, [], $edge) === 401);
    assert($cancel($id, $stranger, $edge) === 404);
    assert($cancel($ids['another@example.invalid'], $origin, $edge, $jar) === 404);
    assert($cancel($id, $origin, $edge + 0.000001, $jar) === 409);
    assert($cancel($id, $origin, $edge, $jar) === 204);
    $past = $read($detail, $origin, jar:$jar);
    assert($past['history'] === [['id' => $id,'email' => 'COLLEAGUE@EXAMPLE.INVALID','status' => 'canceled']]);
    assert(!isset($past['streamUrl'],$past['cancellableOwnSeatId']) && !$past['registrations']);
    assert(array_column($read($list, $origin, jar:$jar)['historyEvents'], 'id') === ['lesson']);
    $history = $read($list, $origin, jar:$jar)['historyEvents'][0];
    assert(!isset($history['invitationSource']) && !isset($history['freeParticipation']));
    assert($cancel($ids['another@example.invalid'], $owner, $edge) === 204);
    assert(count($read($detail, $owner)['registrations']) === 1);
    assert((int) $db->query('SELECT count(*) FROM seat_allocations')->fetchColumn() === 1);
    assert((int) $db->query("SELECT count(*) FROM registration_confirmations WHERE delivery_key='confirmation'")->fetchColumn() === 1);
    $batch['lesson']['published'] = true;
    $projection->import($batch);
    $register->register('lesson', $ownerId, 'again', [['name' => 'Коллега', 'email' => 'Colleague@example.invalid', 'mode' => 'online']]);
    $ambiguous = array_column($read($detail, $owner)['registrations'], 'id', 'email')['Colleague@example.invalid'];
    $beforeResolution = $read($detail, $origin, jar:$jar);
    assert(!$beforeResolution['registrations']);
    assert($cancel($ambiguous, $origin, $edge, $jar) === 404 && $cancel($ambiguous, $stranger, $edge) === 404);
    $target = (int)$db->query("SELECT id FROM accounts WHERE email='Colleague@example.invalid'")->fetchColumn();
    $resolve = proc_open([PHP_BINARY,dirname(__DIR__).'/bin/resolve-registration-owner.php',$ambiguous,(string)$target], [], $pipes);
    assert(proc_close($resolve) === 0);
    assert(array_column($read($detail, $origin, jar:$jar)['registrations'], 'id') === [$ambiguous]);
    $read($detail, $stranger, 404);
    assert($cancel($id, $origin, $edge + 1, $jar) === 204);
    assert((int) $db->query('SELECT count(*) FROM seat_allocations')->fetchColumn() === 2);
    assert($cancel($ids['owner@example.invalid'], $owner, $edge) === 204);
    $recipients = $db->prepare("SELECT delivery_key FROM registration_confirmations WHERE registration_id=?
        AND delivery_key <> 'confirmation' ORDER BY delivery_key");
    foreach ([
        $id => ['COLLEAGUE@EXAMPLE.INVALID', 'owner@example.invalid'],
        $ids['another@example.invalid'] => ['another@example.invalid', 'owner@example.invalid'],
        $ids['owner@example.invalid'] => ['owner@example.invalid'],
    ] as $registration => $expectedRecipients) {
        $recipients->execute([$registration]);
        assert($recipients->fetchAll(PDO::FETCH_COLUMN) === $expectedRecipients);
    }
    $paid = array_replace($batch['lesson'], ['id' => 'paid','price' => '2.50','published' => true]);
    $collisionJar = $jar;
    $account = $create('paid-member@example.invalid');
    $cookie = $call('sessions/browser', 'POST', $origin, body:$account)->headers->getCookies()[0];
    $jar = [$cookie->getName() => $cookie->getValue()];
    $projection->import([$paid]);
    $holds = new \App\Registration\PaidHold($db);
    $participants = array_map(fn ($n) => ['name' => 'Коллега','email' => "hold$n@example.invalid",'mode' => 'online'], [1,2]);
    $unused = $holds->reserve('paid', $ownerId, 'withdraw', $participants);
    $ownHold = $read("$list/paid", $owner)['holds'][0];
    assert($ownHold['amount'] === '5.00' && $ownHold['id'] === $unused && $ownHold['canWithdraw']);
    assert(array_column($ownHold['members'], 'email') === array_column($participants, 'email'));
    $read("$list/paid", $stranger, 404);
    $withdraw = fn ($hold, $auth, $at = null, $outcome = null) => $call(
        "$list/paid/holds/$hold".($outcome === null ? '' : '?acceptedPaidOutcome='.$outcome),
        'DELETE',
        $auth + ['REQUEST_TIME_FLOAT' => $at ?? microtime(true)]
    )->getStatusCode();
    assert($withdraw($unused, []) === 401 && $withdraw($unused, $stranger) === 404);
    $left = $db->prepare('SELECT count(*) FROM seat_allocations WHERE allocation_key=?');
    $left->execute([$unused]);
    assert($left->fetchColumn() === 2);
    $projection->import([array_replace($paid, ['startsAt' => date(DATE_ATOM, time() + 1200)])]);
    assert($withdraw($unused, $owner) === 204);
    assert((new \App\Registration\CheckoutState($db))->read('paid', $unused, $ownerId, '') === [
        'groupId' => $unused, 'status' => 'canceled',
    ]);
    $read("$list/paid", $stranger, 404);
    $projection->import([$paid]);
    $left->execute([$unused]);
    assert($left->fetchColumn() === 0 && !$holds->beginPayment('paid', $unused));
    $replacement = $holds->reserve('paid', $ownerId, 'replacement', $participants);
    assert($withdraw($unused, $owner) === 204);
    $left->execute([$replacement]);
    assert($left->fetchColumn() === 2);
    assert($db->query('SELECT count(*) FROM paid_payment_attempts')->fetchColumn() === 0);
    $hold = $holds->reserve('paid', $ownerId, 'order', [['name' => 'Коллега','email' => $account['email'],'mode' => 'online']]);
    assert($holds->beginPayment('paid', $hold));
    $byHold = array_column($read("$list/paid", $owner)['holds'], null, 'id');
    assert($byHold[$replacement]['status'] === 'awaiting_payment');
    assert($byHold[$replacement]['startPayment']['key'] === 'replacement');
    assert($byHold[$replacement]['startPayment']['participants'] == $participants);
    assert($byHold[$hold]['status'] === 'checking' && !isset($byHold[$hold]['startPayment']) && !isset($byHold[$hold]['paymentUrl']));
    $read("$list/paid", $origin, 404, $jar);
    $holds->authorizeSend('paid', $hold);
    $start = time() + 1200;
    $projection->import([array_replace($paid, ['startsAt' => date(DATE_ATOM, $start)])]);
    $received = time() + 60;
    $challenge = $call("$list/paid/holds/$hold", 'DELETE', $owner + ['REQUEST_TIME_FLOAT' => $received]);
    assert($challenge->getStatusCode() === 409 && json_decode($challenge->getContent(), true) === [
        'error' => 'paid_outcome_confirmation_required', 'requiredPaidOutcome' => 'keep_paid_group',
    ]);
    assert($withdraw($hold, $owner, $received, 'cancel_full_refund') === 409);
    $left->execute([$hold]);
    assert($left->fetchColumn() === 1);
    assert($db->query("SELECT withdrawal_requested_at IS NULL AND accepted_paid_outcome IS NULL FROM paid_hold_requests WHERE hold_id='$hold'")->fetchColumn());
    assert($withdraw($hold, $owner, $received, 'keep_paid_group') === 202);
    assert($withdraw($hold, $owner, $received + 60) === 202);
    assert($db->query("SELECT withdrawal_requested_at=to_timestamp($received) AND accepted_paid_outcome='keep_paid_group'
        FROM paid_hold_requests WHERE hold_id='$hold'")->fetchColumn());
    $projection->import([$paid]);
    $left->execute([$hold]);
    assert($left->fetchColumn() === 1);
    $statuses = fn ($event) => array_column($event['payments'], 'status', 'groupId');
    $state = fn () => $read("$list/paid", $owner);
    assert($statuses($state()) === [$hold => 'checking']);
    $summary = array_column($read($list, $owner)['events'], null, 'id');
    assert($statuses($summary['paid']) === [$hold => 'checking']);
    assert(!$state()['isParticipant'] && !isset($state()['streamUrl']) && $state()['registrations'] === []);
    $read("$list/paid", $origin, 404, $jar);
    $worker = new \App\Registration\PaymentNotifications($db);
    $apply = function ($hold, $amount = '2.50') use ($db, $worker) {
        $object = ['id' => $db->query('SELECT gen_random_uuid()')->fetchColumn(),'metadata' => ['order_id' => $hold],
            'amount' => ['value' => $amount,'currency' => 'RUB'],'status' => 'succeeded','paid' => true,
            'captured_at' => (new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP')];
        $db->beginTransaction();
        $result = $worker->applyStatus('payment.succeeded', $object);
        $db->commit();
        return $result;
    };
    assert($apply($hold) === 'confirmed' && $statuses($state()) === [$hold => 'confirmed']);
    assert($withdraw($hold, $owner) === 409);
    $colleague = $read("$list/paid", $origin, jar:$jar);
    assert(isset($colleague['streamUrl']) && !isset($colleague['payments']));
    $paidSummary = array_column($read($list, $origin, jar:$jar)['events'], null, 'id')['paid'];
    assert($paidSummary['isParticipant'] && !isset($paidSummary['freeParticipation']));
    $unsent = $holds->reserve('paid', $ownerId, 'unsent', [['name' => 'Имя','email' => 'unsent@example.invalid','mode' => 'online']]);
    assert($holds->beginPayment('paid', $unsent));
    $expire = $db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes' WHERE hold_id=?");
    $expire->execute([$unsent]);
    $db->prepare("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes' WHERE allocation_key=?")->execute([$unsent]);
    $expired = $state();
    $endedHold = array_column($expired['holds'], null, 'id')[$unsent];
    assert($endedHold['status'] === 'expired' && !$endedHold['canWithdraw']);
    assert(!isset($endedHold['paymentUrl']) && !isset($endedHold['startPayment']) && !isset($statuses($expired)[$unsent]));
    assert((new \App\Registration\CheckoutState($db))->read('paid', $unsent, $ownerId, '') === [
        'groupId' => $unsent, 'status' => 'expired',
    ]);
    $second = $holds->reserve('paid', $ownerId, 'second', [['name' => 'Другой','email' => 'second@example.invalid','mode' => 'online']]);
    assert($holds->beginPayment('paid', $second));
    $holds->authorizeSend('paid', $second);
    $expire->execute([$second]);
    $db->prepare('DELETE FROM seat_allocations WHERE allocation_key=?')->execute([$second]);
    $holds->reserve('paid', 'other', 'replacement', [['name' => 'Другой','email' => 'second@example.invalid','mode' => 'online']]);
    assert($apply($second) === 'refund_required_duplicate');
    assert($statuses($state()) === [$second => 'refunding',$hold => 'confirmed']);
    $db->exec('UPDATE payment_refunds SET refund_id=gen_random_uuid()');
    assert($statuses($state()) === [$second => 'refunded',$hold => 'confirmed']);
    assert(!isset($read("$list/paid", $origin, jar:$jar)['payments']));
    $read("$list/paid", $stranger, 404);
    // Время получения команды задаётся отдельно от доставки результата шлюза.
    foreach (['after' => 1200,'day' => 86400,'halfHour' => 1800,'equal' => 3600,'self' => 86400] as $case => $untilStart) {
        $at = time() + 30;
        $projection->import([array_replace($paid, ['startsAt' => date(DATE_ATOM, $at + $untilStart)])]);
        $id = $holds->reserve('paid', $ownerId, $case, array_map(fn ($n) =>
            ['name' => 'Коллега','email' => $case === 'self' && $n === 1 ? 'OWNER@example.invalid' : "$case$n@example.invalid",'mode' => 'online'], [1,2]));
        assert($holds->beginPayment('paid', $id));
        $holds->authorizeSend('paid', $id);
        if ($case === 'equal' || $case === 'after') {
            $db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes' WHERE hold_id=?")->execute([$id]);
            $db->prepare("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes' WHERE allocation_key=?")->execute([$id]);
            $details = array_column($state()['holds'], null, 'id')[$id];
            assert($details['status'] === 'checking' && $details['canWithdraw']);
            assert($withdraw($id, $stranger, $at) === 404);
        }
        $accepted = $untilStart >= 86400 ? 'cancel_full_refund' : ($untilStart >= 1800 ? 'cancel_no_refund' : 'keep_paid_group');
        assert($withdraw($id, $owner, $at, $accepted) === 202);
        assert($withdraw($id, $owner, $at + 120) === 202);
        assert(!array_column($state()['holds'], null, 'id')[$id]['canWithdraw']);
        $left->execute([$id]);
        assert($left->fetchColumn() === 2);
        $payment = $db->query('SELECT gen_random_uuid()')->fetchColumn();
        $object = ['id' => $payment,'metadata' => ['order_id' => $id],'amount' => ['value' => '5.00','currency' => 'RUB'],
            'paid' => true,'status' => 'succeeded','captured_at' => date(DATE_ATOM, $at + match ($case) {
                'after' => 1,'equal' => 0,default => -1
            })];
        $db->beginTransaction();
        $outcome = $worker->applyStatus('payment.succeeded', $object);
        assert($outcome === match ($case) {
            'after' => 'refund_after_withdrawal','equal' => 'withdrawal_time_conflict',default => 'paid_group_withdrawn'
        });
        assert($worker->applyStatus('payment.succeeded', $object) === ($case === 'equal' ? $outcome : 'already_processed'));
        $db->commit();
        $refund = $db->prepare("SELECT request_body::json->'amount'->>'value' FROM payment_refunds WHERE payment_id=?");
        $refund->execute([$payment]);
        assert($refund->fetchColumn() === (in_array($case, ['after','day','self'], true) ? '5.00' : false));
        $left->execute([$id]);
        assert($left->fetchColumn() === ($case === 'equal' ? 2 : 0));
        $mail = $db->prepare('SELECT delivery_key,booker_group_notice FROM registration_confirmations c
            JOIN registrations r ON r.id=c.registration_id WHERE r.group_id=? ORDER BY delivery_key');
        $mail->execute([$id]);
        $expectedMail = match ($case) {
            'day','halfHour' => ["{$case}1@example.invalid" => false,"{$case}2@example.invalid" => false,'owner@example.invalid' => true],
            'self' => ['owner@example.invalid' => true,'self2@example.invalid' => false],default => [],
        };
        assert($mail->fetchAll(PDO::FETCH_KEY_PAIR) === $expectedMail);
        if ($case === 'self' && getenv('TEST_GROUP_SMTP') === '1') {
            $inboxUrl = 'http://127.0.0.1:8025/api/v1/messages';
            $previous = array_column(json_decode(file_get_contents($inboxUrl), true, flags:JSON_THROW_ON_ERROR)['messages'], 'ID');
            $db->prepare("UPDATE registration_confirmations SET available_at=now()+interval '1 day'
                WHERE registration_id NOT IN (SELECT id FROM registrations WHERE group_id=?)")->execute([$id]);
            $sender = new \App\Registration\ConfirmationDelivery($db, 'smtp://127.0.0.1:2525', new \App\Account\AccountOrigin(new \App\Account\AccountConfig()), new \App\Registration\RegistrationMail());
            assert($sender->deliverNext() && $sender->deliverNext() && !$sender->deliverNext());
            $inbox = json_decode(file_get_contents($inboxUrl), true, flags:JSON_THROW_ON_ERROR);
            $bodies = [];
            foreach ($inbox['messages'] as $message) {
                if ($message['Subject'] !== 'Запись отменена' || in_array($message['ID'], $previous, true)) {
                    continue;
                }
                $body = json_decode(file_get_contents('http://127.0.0.1:8025/api/v1/message/'.$message['ID']), true, flags:JSON_THROW_ON_ERROR);
                assert(count($body['To']) === 1);
                $bodies[$body['To'][0]['Address']][] = $body['Text'];
            }
            assert(count($bodies) === 2 && count($bodies['owner@example.invalid']) === 1 && count($bodies['self2@example.invalid']) === 1);
            assert(str_contains($bodies['owner@example.invalid'][0], 'вашей группы'));
            assert(str_contains($bodies['self2@example.invalid'][0], 'self2@example.invalid')
                && !str_contains($bodies['self2@example.invalid'][0], 'owner@example.invalid'));
        }
        assert($withdraw($id, $owner) === ($case === 'equal' ? 202 : 204));
    }
    // Уведомление уже держит блокировку события, когда API получает отказ от владельца.
    $race = $holds->reserve('paid', $ownerId, 'race', [['name' => 'Тест','email' => 'race@example.invalid','mode' => 'online']]);
    assert($holds->beginPayment('paid', $race));
    $holds->authorizeSend('paid', $race);
    $object = ['id' => $db->query('SELECT gen_random_uuid()')->fetchColumn(),'metadata' => ['order_id' => $race],
        'amount' => ['value' => '2.50','currency' => 'RUB'],'status' => 'succeeded','paid' => true,
        'captured_at' => (new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP')];
    // Деньги уже списаны, но сообщение шлюза ещё не доставлено.
    assert($withdraw($race, $owner) === 409);
    $db->beginTransaction();
    assert($worker->applyStatus('payment.succeeded', $object) === 'confirmed');
    $child = proc_open([PHP_BINARY,'-r', <<<'PHP'
        require 'vendor/autoload.php';
        putenv('PGAPPNAME='.$argv[3]);
        $request = Symfony\Component\HttpFoundation\Request::create('/api/v1/me/events/paid/holds/'.$argv[1],
            'DELETE',server:['HTTP_AUTHORIZATION'=>$argv[2]]);
        echo (new App\Kernel('test',false))->handle($request)->getStatusCode();
        PHP,$race,$owner['HTTP_AUTHORIZATION'],$schema], [1 => ['pipe','w']], $pipes);
    try {
        $deadline = microtime(true) + 5;
        do {
            $db->query('SELECT pg_stat_clear_snapshot()');
            $waiting = $db->query("SELECT EXISTS(SELECT FROM pg_stat_activity WHERE application_name='$schema' AND wait_event_type='Lock')")->fetchColumn();
            if (!$waiting) {
                usleep(10000);
            }
        } while (!$waiting && microtime(true) < $deadline);
        assert($waiting);
    } finally {
        $db->commit();
    }
    assert(stream_get_contents($pipes[1]) === '409');
    fclose($pipes[1]);
    assert(proc_close($child) === 0);
    assert($db->query("SELECT withdrawal_requested_at IS NULL FROM paid_hold_requests WHERE hold_id='$race'")->fetchColumn());
    assert($db->query("SELECT count(*) FROM registrations WHERE group_id='$race' AND cancelled_at IS NULL")->fetchColumn() === 1);
    $acceptedAt = time() + 1;
    $projection->import([array_replace($paid, ['startsAt' => date(DATE_ATOM, $acceptedAt + 86399)])]);
    assert($withdraw($race, $owner, $acceptedAt, 'cancel_full_refund') === 409);
    assert($withdraw($race, $owner, $acceptedAt, 'cancel_no_refund') === 204);
    assert($db->query("SELECT count(*) FROM registrations WHERE group_id='$race' AND cancelled_at IS NULL")->fetchColumn() === 0);
    $projection->import([$paid]);
    foreach ([false,true] as $pending) {
        $ended = $holds->reserve('paid', $ownerId, 'expired-'.(int)$pending, [
            ['name' => 'Тест','email' => 'expired'.(int)$pending.'@example.invalid','mode' => 'online']]);
        if ($pending) {
            assert($holds->beginPayment('paid', $ended));
            $holds->authorizeSend('paid', $ended);
        }
        $db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes' WHERE hold_id=?")->execute([$ended]);
        $db->prepare("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes' WHERE allocation_key=?")->execute([$ended]);
        if ($pending) {
            assert($withdraw($ended, $owner, null, 'cancel_full_refund') === 202);
            $db->beginTransaction();
            $object['metadata']['order_id'] = $ended;
            $object['id'] = $db->query('SELECT gen_random_uuid()')->fetchColumn();
            $object['status'] = 'canceled';
            $object['paid'] = false;
            $object['captured_at'] = null;
            assert($worker->applyStatus('payment.canceled', $object) === 'nonpayment_confirmed');
            $db->commit();
            $left->execute([$ended]);
            assert($left->fetchColumn() === 0 && $withdraw($ended, $owner) === 204);
        } else {
            assert(!array_column($state()['holds'], null, 'id')[$ended]['canWithdraw']);
            assert($withdraw($ended, $owner) === 409);
        }
    }
    $groupEvent = array_replace($paid, ['id' => 'paid-group','startsAt' => '2100-01-03T12:00:00+03:00']);
    $projection->import([$groupEvent]);
    $group = $holds->reserve('paid-group', $ownerId, 'pair', [
        ['name' => 'Коллега','email' => $account['email'],'mode' => 'online'],
        ['name' => 'Второй','email' => 'second@example.invalid','mode' => 'online'],
    ]);
    assert($holds->beginPayment('paid-group', $group) && $apply($group, '5.00') === 'confirmed');
    $groupEvent['startsAt'] = $paid['startsAt'];
    $projection->import([$groupEvent]);
    $path = "$list/paid-group";
    $members = array_column($read($path, $owner)['registrations'], 'id', 'email');
    assert(count($members) === 2);
    $own = $members[$account['email']];
    $other = $members['second@example.invalid'];
    assert(array_column($read($path, $origin, jar:$jar)['registrations'], 'id') === [$own]);
    $drop = fn ($id, $headers, $at, $cookies = []) => $call(
        "$path/registrations/$id",
        'DELETE',
        $headers + ['REQUEST_TIME_FLOAT' => $at],
        $cookies
    )->getStatusCode();
    assert($drop($own, [], $edge) === 401 && $drop($own, $stranger, $edge) === 404);
    assert($drop($other, $origin, $edge, $jar) === 404);
    assert($drop($own, $origin, $edge + 0.000001, $jar) === 409);
    $left->execute([$group]);
    assert($left->fetchColumn() === 2);
    assert($drop($own, $origin, $edge, $jar) === 204 && $drop($own, $origin, $edge + 1, $jar) === 204);
    $cancelled = $read($path, $origin, jar:$jar);
    assert(!isset($cancelled['holds']) && !isset($cancelled['payments']));
    assert($statuses($read($path, $owner))[$group] === 'confirmed');
    assert((new \App\Registration\CheckoutState($db))->read('paid-group', $group, $ownerId, '') === [
        'groupId' => $group, 'status' => 'confirmed',
    ]);
    assert(array_column($cancelled['history'], 'id') === [$own] && !$cancelled['registrations'] && !isset($cancelled['streamUrl']));
    $left->execute([$group]);
    assert($left->fetchColumn() === 1 && array_column($read($path, $owner)['registrations'], 'id') === [$other]);
    $groupEvent['startsAt'] = '2100-01-04T12:00:00+03:00';
    $groupEvent['price'] = '99.00';
    $projection->import([$groupEvent]);
    $dayBefore = strtotime($groupEvent['startsAt']) - 86400;
    $staffPath = "organizer/events/paid-group/registrations/$other";
    $adminDrop = fn ($at) => $call($staffPath, 'DELETE', $stranger + ['REQUEST_TIME_FLOAT' => $at])->getStatusCode();
    $staffId = $db->query("SELECT id FROM accounts WHERE email='colleague@example.invalid'")->fetchColumn();
    $db->prepare("INSERT INTO staff_roles VALUES (?,'organizer')")->execute([$staffId]);
    $db->prepare("INSERT INTO organizer_assignments VALUES ('paid-group',?) ON CONFLICT(event_id) DO UPDATE SET account_id=excluded.account_id")->execute([$staffId]);
    $db->exec("UPDATE organizer_source SET checked_at=now()");
    assert($adminDrop($dayBefore) === 403);
    $db->prepare("INSERT INTO staff_roles VALUES (?,'admin')")->execute([$staffId]);
    assert($adminDrop($dayBefore + 86400 - 1799) === 409);
    assert($adminDrop($dayBefore) === 204 && $adminDrop($dayBefore + 1) === 204);
    $db->exec("DELETE FROM staff_roles WHERE role='admin'");
    assert($adminDrop($dayBefore) === 403);
    assert($drop($other, $owner, $dayBefore + 1) === 204);
    $shares = $db->prepare("SELECT f.request_body::json->'amount'->>'value' FROM payment_refunds f
        JOIN paid_payment_attempts p ON p.gateway_payment_id=f.payment_id WHERE p.hold_id=?");
    $shares->execute([$group]);
    assert($shares->fetchAll(PDO::FETCH_COLUMN) === ['2.50']);
    $basis = $db->prepare("SELECT (cancellation_event_start - cancelled_at = interval '24 hours')::int FROM registrations WHERE id=?");
    $basis->execute([$other]);
    assert($basis->fetchColumn() === 1);
    $left->execute([$group]);
    assert($left->fetchColumn() === 0 && $statuses($read($path, $owner)) === [$group => 'refunding']);
    $seats = fn () => array_column($read($path, $owner)['payments'][0]['canceledSeats'], 'status', 'email');
    assert($seats() === [$account['email'] => 'no_refund','second@example.invalid' => 'refunding']);
    $db->prepare('UPDATE payment_refunds SET refund_id=gen_random_uuid() WHERE registration_id=?')->execute([$other]);
    assert($seats()['second@example.invalid'] === 'refunded');
    assert($statuses($read($path, $owner)) === [$group => 'canceled']);
    // Один аккаунт с двумя видами сессий; тестовый домен доступен только внутри этого процесса.
    putenv('CONTENT_SOURCE=bitrix');
    putenv('REGISTRATION_EMPLOYEE_DOMAINS=staff.example.invalid');
    $staffCreds = $create('token@staff.example.invalid');
    $staffToken = $bearer($staffCreds);
    $staffCookie = $call('sessions/browser', 'POST', $origin, body:$staffCreds)->headers->getCookies()[0];
    $staffJar = [$staffCookie->getName() => $staffCookie->getValue()];
    $features = array_map(fn ($name) => ['name' => $name,'enabled' => true,'strategies' => [
        ['name' => 'default','parameters' => (object)[]]]], ['free-registration-staff','paid-registration-staff']);
    $db->prepare('INSERT INTO registration_flag_snapshot VALUES(true,?) ON CONFLICT(singleton) DO UPDATE SET config=excluded.config')
        ->execute([json_encode(['version' => 1,'features' => $features])]);
    $projection->import([$batch['lesson'],$paid]);
    foreach (['lesson','paid'] as $eventId) {
        $access = "events/$eventId/registration-access";
        assert($read($access, $staffToken)['available'] === true);
        assert($read($access, $origin, jar:$staffJar) === $read($access, $staffToken));
        assert($read($access, $owner, 403) === $read($access, $origin, 403, $jar));
    }
    $command = ['participants' => [['name' => 'Сотрудник','email' => $staffCreds['email'],'mode' => 'online']]];
    $key = ['HTTP_IDEMPOTENCY_KEY' => 'token-test'];
    $counts = fn () => $db->query('SELECT (SELECT count(*) FROM paid_hold_requests),
        (SELECT count(*) FROM seat_allocations),(SELECT count(*) FROM paid_payment_attempts)')->fetch(PDO::FETCH_NUM);
    $before = $counts();
    assert($call('events/paid/paid-checkout', 'POST', $owner + $key, body:$command)->getStatusCode() === 403);
    assert($call('events/paid/paid-checkout', 'POST', $origin + $key, $jar, $command)->getStatusCode() === 403);
    assert($before === $counts());
    assert($call('events/lesson/registrations', 'POST', $key, body:$command)->getStatusCode() === 401);
    assert($call('events/lesson/registrations', 'POST', $staffToken + $key, body:$command)->getStatusCode() === 200);
    $created = $read($detail, $origin, jar:$staffJar)['registrations'];
    assert(count($created) === 1 && $created[0]['email'] === $staffCreds['email']);
    assert($cancel($created[0]['id'], $stranger, $edge) === 404);
    assert($cancel($created[0]['id'], $staffToken, $edge) === 204);
    assert(array_column($read($detail, $origin, jar:$staffJar)['history'], 'id') === [$created[0]['id']]);
    // Существующая сессия не даёт доступ без актуального подтверждения адреса.
    $db->exec("UPDATE accounts SET verified_at=NULL WHERE email='Colleague@example.invalid'");
    assert(array_map('intval', $db->query($collisionAudit)->fetch(PDO::FETCH_ASSOC)) === [
        'collision_groups' => 0, 'affected_accounts' => 0,
    ]);
    $read($detail, $origin, 401, $collisionJar);
    $read($detail, $stranger, 404);
    assert($call('sessions/token', 'DELETE', $owner)->getStatusCode() === 204);
    $read($detail, $owner, 401);
    echo "Личный список, детали и разграничение доступа проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
