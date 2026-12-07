<?php
use App\Content\{EventBatch, EventProjection};
use App\Registration\{ConfirmationDelivery, PaymentNotifications, PaymentRefunds};
use GuzzleHttp\Client;

require '/app/vendor/autoload.php';
// Пробник выполняется и в образе 047, и в кандидате. После refactor-api-payments-module конструкторы требуют
// сервисы Origin и почты; в старом образе их нет, поэтому дополнительные аргументы передаются только кандидату.
function serviceArgs(string $class, int $legacy): array
{
    if ((new ReflectionMethod($class, '__construct'))->getNumberOfRequiredParameters() <= $legacy) {
        return [];
    }
    return $class === PaymentRefunds::class ? [new App\Registration\RegistrationMail()]
        : [new App\Account\AccountOrigin(new App\Account\AccountConfig()), new App\Registration\RegistrationMail()];
}
if (getenv('DB_DSN') !== 'pgsql:host=db;dbname=eventhub' || !is_dir('/evidence')
    || (int)ini_get('zend.assertions') !== 1 || !(bool)ini_get('assert.exception')) exit(2);
umask(0077);
$phase = $argv[1];
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$api = new Client(['base_uri'=>'http://api:8080/api/v1/', 'allow_redirects'=>false, 'http_errors'=>false, 'timeout'=>5]);
$gateway = new Client(['base_uri'=>'http://gateway:8080','allow_redirects'=>false,'timeout'=>6,
    'auth'=>['eventhub-shop',getenv('GATEWAY_SECRET')]]);
$mail = new Client(['base_uri'=>'http://mail:8025/', 'timeout'=>4]);
function body($response) { return json_decode((string)$response->getBody(), true, flags:JSON_THROW_ON_ERROR); }
function waitFor(string $stage, callable $read) {
    $end = microtime(true)+45;
    do { if ($result=$read()) return $result; usleep(200000); } while (microtime(true)<$end);
    throw new RuntimeException("Истекло ожидание: $stage");
}
$one = static function ($sql, ...$args) use ($db) {
    $q=$db->prepare($sql); $q->execute($args); return $q->fetchColumn();
};
$ext = fn()=>body($gateway->get('/_admin/state'));
$inbox = fn()=>body($mail->get('api/v1/messages?limit=100'))['messages'];
$file='/evidence/state.json';
$event='print-studio';
$path="me/events/$event";
$stream='https://stream.example.invalid/slot';
$people=['owner@staff.invalid','guest@example.invalid'];
$state=$phase==='pending' ? [] : json_decode(file_get_contents($file),true,flags:JSON_THROW_ON_ERROR);
if ($phase==='pending') {
    assert(!file_exists($file) && !$one('SELECT count(*) FROM events') && !$one('SELECT count(*) FROM accounts'));
    assert(!$ext()['payments'] && !$inbox());
    $row=EventBatch::parse(file_get_contents('/events.json'))[$event];
    $row=array_replace($row,['format'=>'hybrid','price'=>'2.50','hallCapacity'=>2,
        'registrationOpensAt'=>'2000-01-01T00:00:00+03:00','startsAt'=>'2100-01-01T12:00:00+03:00','streamUrl'=>$stream]);
    (new EventProjection($db))->import([$row]);
    $db->prepare('INSERT INTO registration_flag_snapshot VALUES(true,?) ON CONFLICT(singleton) DO UPDATE SET config=excluded.config')
        ->execute([file_get_contents('/staff-flags.json')]);
    $id=$one("INSERT INTO accounts(email,password_hash,verified_at) VALUES (?,'-',now()) RETURNING id",$people[0]);
    $state['token']=bin2hex(random_bytes(32));
    $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
        VALUES (?,'token',?,now()+interval '30 minutes',?)")->execute([$id,hash('sha256',$state['token']),bin2hex(random_bytes(32))]);
}
$auth=['headers'=>['Authorization'=>'Bearer '.$state['token']]];
if ($phase==='pending') {
    foreach ($people as $i=>$email) {
        $options=['headers'=>$auth['headers']+['Idempotency-Key'=>"order-$i"],
            'json'=>['participants'=>[['name'=>'Участник','email'=>$email,'mode'=>'hall']]]];
        $response=$api->post("events/$event/paid-checkout",$options);
        assert($response->getStatusCode()===200);
        $order=body($response);
        $h=$order['groupId']; $p=basename($order['confirmationUrl']);
        assert($order['confirmationUrl']==="http://gateway:8080/pay/$p");
        $state['urls'][]=$order['confirmationUrl'];
        assert($one('SELECT gateway_payment_id FROM paid_payment_attempts WHERE hold_id=? AND captured_at IS NULL',$h)===$p);
        $state['holds'][]=$h; $state['payments'][]=$p;
        $payment=$ext()['payments'][$p];
        assert($payment['metadata']['order_id']===$h && $payment['status']==='pending' && $payment['amount']===250);
    }
    assert($one('SELECT count(*) FROM seat_allocations WHERE expires_at>now()')===2);
    assert(!$one('SELECT count(*) FROM registrations'));
    file_put_contents($file,json_encode($state,JSON_THROW_ON_ERROR));
    echo "047: две незавершённые оплаты по 250 копеек, два временных места.\n";
    exit;
}

$worker=new PaymentNotifications($db);
$sender=new ConfirmationDelivery($db,'smtp://mail:1025',...serviceArgs(ConfirmationDelivery::class,2));
$refunds=new PaymentRefunds($db,$gateway,...serviceArgs(PaymentRefunds::class,2));
$withdraw=$path.'/holds/'.$state['holds'][1];
$open=fn($token)=>$api->post('registration-stream',['form_params'=>['token'=>$token]]);
// Проверяем реальные доставки двойника, а не воспроизводим тело или подпись в тесте.
$delivered=function ($type,$object) use ($gateway,$one) {
    $rows=waitFor("две доставки $type",function() use ($gateway,$type,$object) {
        $all=body($gateway->get('/_admin/deliveries'));
        $rows=array_values(array_filter($all,fn($r)=>$r['event']===$type && $r['object_id']===$object));
        return count($rows)>=2 ? $rows : false;
    });
    assert(count($rows)===2 && count(array_unique(array_column($rows,'event_id')))===1);
    $copies=array_column($rows,'copy'); sort($copies);
    assert($copies===['duplicate','original'] && array_column($rows,'status')===[204,204]);
    assert($one('SELECT count(*) FROM gateway_notifications WHERE event_id=?',$rows[0]['event_id'])===1);
};
if ($phase==='settle') {
    assert($one("SELECT is_nullable FROM information_schema.columns WHERE table_schema='public'
        AND table_name='paid_hold_requests' AND column_name='accepted_paid_outcome'")==='YES');
    foreach ($state['payments'] as $i=>$p) {
        $before = hrtime(true);
        $back=$gateway->post($state['urls'][$i].'/confirm');
        assert($back->getStatusCode()===303 && $back->getHeaderLine('Location')==="https://web.example.invalid/me/events/$event");
        $delivered('payment.succeeded',$p);
        assert(hrtime(true)-$before >= 29000000000, 'Не наблюдалась задержка оригинала уведомления');
        assert($worker->processNext() && !$worker->processNext());
    }
    assert($one("SELECT count(*) FROM gateway_notifications WHERE outcome='confirmed'")===2);
    assert($one('SELECT count(*) FROM registration_groups')===2);
    assert($one('SELECT count(*) FROM seat_allocations WHERE expires_at IS NULL')===2);
    $state['seats']=$db->query('SELECT email,id FROM registrations WHERE cancelled_at IS NULL')->fetchAll(PDO::FETCH_KEY_PAIR);
    assert(count($state['seats'])===2);

    // Единственный синтетический сетевой сбой: закрытый SMTP-порт именно тестового Mailpit.
    assert((new ConfirmationDelivery($db,'smtp://mail:1',...serviceArgs(ConfirmationDelivery::class,2)))->deliverNext());
    $failed=$db->query("SELECT registration_id,pending_stream_token FROM registration_confirmations
        WHERE attempts=1 AND last_error IS NOT NULL AND sent_at IS NULL AND available_at>now()")->fetchAll(PDO::FETCH_KEY_PAIR);
    assert(count($failed)===1 && !$inbox());
    // Не меняем available_at: ждём штатной повторной отправки.
    waitFor('повтор SMTP',function() use ($sender,$one) {
        $sender->deliverNext();
        return $one('SELECT count(*) FROM registration_confirmations WHERE sent_at IS NOT NULL')===2;
    });
    assert(!$sender->deliverNext() && !$one('SELECT count(pending_stream_token) FROM registration_confirmations'));
    assert($one('SELECT attempts FROM registration_confirmations WHERE registration_id=?',array_key_first($failed))===2);
    assert($one('SELECT count(*) FROM registration_stream_grants')===2);
    $messages=$inbox(); assert(count($messages)===2);
    foreach ($messages as $m) {
        $email=$m['To'][0]['Address'];
        assert(count($m['To'])===1 && isset($state['seats'][$email]) && !isset($state['links'][$email]));
        $text=body($mail->get('api/v1/message/'.$m['ID']))['Text'];
        assert(!str_contains($text,$stream) && preg_match('~https://api\.example\.invalid/api/v1/registration-stream#([a-f0-9]{64})\b~',$text,$link));
        $state['links'][$email]=$link[1];
        if (isset($failed[$state['seats'][$email]])) assert($link[1]===$failed[$state['seats'][$email]]);
        $reply=$open($link[1]);
        assert($reply->getStatusCode()===303 && $reply->getHeaderLine('Location')===$stream);
    }
    $denied=$api->delete($withdraw,$auth);
    assert($denied->getStatusCode()===409 && body($denied)['requiredPaidOutcome']==='cancel_full_refund');
    assert($one('SELECT count(*) FROM paid_hold_requests WHERE withdrawal_requested_at IS NOT NULL')===0);
    assert($api->delete($withdraw.'?acceptedPaidOutcome=cancel_full_refund',$auth)->getStatusCode()===204);
    assert($one('SELECT accepted_paid_outcome FROM paid_hold_requests WHERE hold_id=?',$state['holds'][1])==='cancel_full_refund');
    assert($one('SELECT count(*) FROM payment_refunds WHERE refund_id IS NULL')===1 && !$ext()['refunds']);
    file_put_contents($file,json_encode($state,JSON_THROW_ON_ERROR));
    echo "Кандидат: дубли webhook, SMTP-повтор, ссылки и согласие проверены. Возврат ожидает обработки.\n";
    exit;
}
assert($phase==='rollback');
assert($refunds->processNext() && !$refunds->processNext());
$r=$db->query('SELECT refund_id,payment_id,request_body FROM payment_refunds')->fetchAll(PDO::FETCH_ASSOC);
assert(count($r)===1 && $r[0]['payment_id']===$state['payments'][1]);
$refund=$r[0]['refund_id'];
assert(json_decode($r[0]['request_body'],true)['amount']['value']==='2.50');
$delivered('refund.succeeded',$refund);
assert($worker->processNext() && !$worker->processNext());
assert($refunds->deliverNext('smtp://mail:1025') && !$refunds->deliverNext('smtp://mail:1025'));
while ($sender->deliverNext()) {}
$ledger=$ext();
assert(count($ledger['payments'])===2 && count($ledger['refunds'])===1 && count($ledger['deliveries'])===6);
$external=$ledger['refunds'][$refund];
assert($external['payment_id']===$r[0]['payment_id'] && $external['amount']===250 && $external['status']==='succeeded');
assert($one('SELECT count(*) FROM paid_payment_attempts')===2 && $one('SELECT count(*) FROM registrations')===2);
foreach ($state['payments'] as $i=>$p) {
    $payment=$ledger['payments'][$p];
    assert($payment['status']==='succeeded' && $payment['amount']===250 && $payment['refunded']===$i*250);
    assert($one("SELECT request_body::json#>>'{amount,value}' FROM paid_payment_attempts
        WHERE hold_id=? AND gateway_payment_id=? AND captured_at IS NOT NULL",$state['holds'][$i],$p)==='2.50');
    $reply=$open($state['links'][$people[$i]]);
    assert($reply->getStatusCode()===($i ? 404 : 303) && $reply->getHeaderLine('Location')===($i ? '' : $stream));
}
assert($one('SELECT count(*) FROM seat_allocations')===1);
assert($one('SELECT participant FROM seat_allocations WHERE allocation_key=? AND expires_at IS NULL',$state['holds'][0])===$people[0]);
assert(body($api->get("events/$event/availability"))['remaining']===1);
$detail=$api->get($path,$auth); assert($detail->getStatusCode()===200);
$cabinet=body($detail);
assert(array_column($cabinet['registrations'],'id','email')===[$people[0]=>$state['seats'][$people[0]]]);
assert($cabinet['history']===[['id'=>$state['seats'][$people[1]],'email'=>$people[1],'status'=>'canceled']]);
$statuses=array_column($cabinet['payments'],'status','groupId');
assert(count($cabinet['payments'])===2 && $statuses[$state['holds'][0]]==='confirmed' && $statuses[$state['holds'][1]]==='refunded');
$letters=[];
foreach ($inbox() as $m) $letters[]=$m['Subject'].':'.$m['To'][0]['Address'];
$expected=["Запись подтверждена:$people[0]","Запись подтверждена:$people[1]",
    "Запись отменена:$people[0]","Запись отменена:$people[1]","Оплата возвращена:$people[0]"];
sort($expected); sort($letters); assert($letters===$expected);
echo "Откат на 047: получено 500 копеек, возвращено 250, одно занятое место, пять писем. Кабинет и обе ссылки проверены.\n";
