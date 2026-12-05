<?php
use GuzzleHttp\Client;
require '/app/vendor/autoload.php';
if (getenv('RELEASE_ACCEPTANCE') !== 'isolated' || (int)ini_get('zend.assertions') !== 1) exit(2);
umask(0077);
function until(callable $read) {
    $end = microtime(true)+75;
    do { if ($result=$read()) return $result; usleep(250000); } while (microtime(true)<$end);
    throw new RuntimeException('Истекло ожидание финансового состояния.');
}
function data($response) { return json_decode((string)$response->getBody(),true,flags:JSON_THROW_ON_ERROR); }
$api = new Client(['base_uri'=>'https://api.eventhub.test/api/v1/', 'verify'=>'/run/local-ca.crt',
    'allow_redirects'=>false, 'timeout'=>6, 'http_errors'=>false]);
$db = new PDO(getenv('DB_DSN'),getenv('DB_USER'),getenv('DB_PASSWORD'));
$phase = $argv[1];
$stateFile = '/tmp/acceptance-operations.json';
$state = $phase==='before' ? [] : json_decode(file_get_contents($stateFile),true,flags:JSON_THROW_ON_ERROR);
$mail = fn()=>data($api->get('http://relay:8025/api/v1/messages?limit=100'))['messages'];
$gateway = fn()=>data($api->get('http://gateway:8080/_admin/state'));
$owner = 'owner@staff.invalid';
$second = 'colleague@example.invalid';
$path = 'events/print-studio';
if ($phase==='before') {
    assert(!file_exists($stateFile) && !$db->query('SELECT count(*) FROM accounts')->fetchColumn());
    $creds = ['email'=>$owner,'password'=>bin2hex(random_bytes(24))];
    assert($api->post('accounts',['json'=>$creds])->getStatusCode()===202);
    $token = until(function () use ($api,$mail,$owner) {
        foreach ($mail() as $m) if (array_column($m['To'],'Address')===[$owner]) {
            $letter=data($api->get('http://relay:8025/api/v1/message/'.$m['ID']));
            if (preg_match('/#([0-9a-f]{64})\b/',$letter['Text'],$match)) return $match[1];
        }
        return false;
    });
    assert($api->post('accounts/confirm-email',['json'=>['token'=>$token]])->getStatusCode()===204);
    $state['auth']=['Authorization'=>'Bearer '.data($api->post('sessions/token',['json'=>$creds]))['access_token']];
    foreach ([$owner,$second] as $i=>$email) {
        $options=['headers'=>$state['auth']+['Idempotency-Key'=>bin2hex(random_bytes(16))],
            'json'=>['participants'=>[['name'=>'Участник','email'=>$email,'mode'=>'hall']]]];
        $order=until(function () use ($api,$path,$options) {
            $r=$api->post("$path/paid-checkout",$options);
            return $r->getStatusCode()===200 ? data($r) : false;
        });
        $state['payments'][]=basename($order['confirmationUrl']);
        $state['holds'][]=$order['groupId'];
        if (!$i) {
            assert($api->post($order['confirmationUrl'].'/confirm')->getStatusCode()===303);
            until(fn()=>$db->query('SELECT count(*) FROM registrations')->fetchColumn()===1);
        }
    }
} elseif ($phase==='candidate') {
    $captureAt=microtime(true);
    assert($api->post('https://pay.eventhub.test/pay/'.$state['payments'][1].'/confirm')->getStatusCode()===303);
    until(fn()=>$db->query('SELECT count(*) FROM registrations')->fetchColumn()===2);
} elseif ($phase==='refund') {
    $seat=$state['first'];
    assert($api->delete("me/$path/registrations/$seat",['headers'=>$state['auth']])->getStatusCode()===204);
} elseif ($phase!=='restored') exit(2);

$settled=$phase!=='before';
$refund=$phase==='refund' || $phase==='restored';
$expectedLetters=$settled ? 3 : 2;
if ($refund) $expectedLetters+=2;
until(fn()=>count($mail()) >= $expectedLetters);
$g=until(function () use ($gateway,$settled,$refund) {
    $g=$gateway();
    return count($g['deliveries'])>=($settled?4:2)+($refund?2:0) && count($g['refunds'])===(int)$refund ? $g : false;
});
$attempts=$db->query("SELECT hold_id,gateway_payment_id FROM paid_payment_attempts")->fetchAll(PDO::FETCH_KEY_PAIR);
assert(count($attempts)===2 && count($g['payments'])===2);
foreach ($state['holds'] as $i=>$h) {
    $id=$state['payments'][$i];
    assert($attempts[$h]===$id && $g['payments'][$id]['amount']===250);
    assert($g['payments'][$id]['status']===(!$i || $settled ? 'succeeded' : 'pending'));
}
$detail=data($api->get("me/$path",['headers'=>$state['auth']]));
$registrations=$db->query('SELECT r.id,r.cancelled_at,g.paid_hold_id FROM registrations r JOIN registration_groups g ON r.group_id=g.id')->fetchAll(PDO::FETCH_ASSOC);
assert(count($registrations)===($settled?2:1));
foreach ($registrations as $r) {
    $i=array_search($r['paid_hold_id'],$state['holds'],true);
    assert($i!==false && ($r['cancelled_at']!==null)===(!$i && $refund));
    if (!$i && $phase==='before') $state['first']=$r['id'];
    if (!$i) assert($state['first']===$r['id']);
    if ($i && $phase==='candidate') $state['second']=$r['id'];
    if ($i) assert($state['second']===$r['id']);
    if ($r['cancelled_at']===null) assert(in_array($r['id'],array_column($detail['registrations'],'id'),true));
}
$remaining=data($api->get("$path/availability"))['remaining'];
assert($remaining===(int)$refund && $db->query('SELECT count(*) FROM seat_allocations')->fetchColumn()===2-(int)$refund);
$rep=$db->query('SELECT refund_id,payment_id,request_body FROM payment_refunds')->fetchAll(PDO::FETCH_ASSOC);
assert(count($rep)===(int)$refund);
if ($refund) {
    [$r]=$rep; $ext=$g['refunds'][$r['refund_id']];
    assert($ext['payment_id']===$r['payment_id'] && $r['payment_id']===$state['payments'][0] && $ext['amount']===250
        && $ext['status']==='succeeded' && json_decode($r['request_body'],true)['amount']['value']==='2.50');
    assert(array_sum(array_column($g['payments'],'refunded'))===250);
}
$copies=array_count_values(array_column($g['deliveries'],'event_id'));
assert(count($copies)===($settled?2:1)+(int)$refund && array_unique(array_values($copies))===[2]);
assert(array_unique(array_column($g['deliveries'],'status'))===[204]);
$inbox=$db->query('SELECT event_id FROM gateway_notifications')->fetchAll(PDO::FETCH_COLUMN);
$ids=array_keys($copies); sort($inbox); sort($ids); assert($inbox===$ids);
$amounts=$db->query("SELECT gateway_payment_id,request_body::json->'amount'->>'value' FROM paid_payment_attempts")->fetchAll(PDO::FETCH_KEY_PAIR);
foreach ($state['payments'] as $id) assert($amounts[$id]==='2.50');
$sent=until(function () use ($db,$settled,$refund) {
    $count=$db->query('SELECT count(*) FROM registration_confirmations WHERE sent_at IS NOT NULL')->fetchColumn();
    return $count===($settled?2:1)+(int)$refund ? $count : false;
});
$subjects=[];
foreach ($mail() as $m) {
    assert(count($m['To'])===1 && empty($m['Cc']) && empty($m['Bcc']));
    $subjects[]=$m['Subject'].':'.$m['To'][0]['Address'];
}
$expected=["Подтвердите email:$owner","Запись подтверждена:$owner"];
if ($settled) $expected[]="Запись подтверждена:$second";
if ($refund) array_push($expected,"Запись отменена:$owner","Оплата возвращена:$owner");
sort($expected); sort($subjects); assert($expected===$subjects);
file_put_contents($stateFile,json_encode($state,JSON_THROW_ON_ERROR));
echo json_encode(['stage'=>$phase,'time'=>microtime(true),'captureRequested'=>$captureAt??null,'holds'=>$state['holds'],'paymentIds'=>$state['payments'],
    'registrations'=>$registrations,'remaining'=>$remaining,'refundIds'=>array_column($rep,'refund_id'),
    'amountsMinor'=>array_column($g['payments'],'amount'),'refundedMinor'=>array_sum(array_column($g['payments'],'refunded')),
    'mailCount'=>count($subjects),'confirmationOrCancellationJobsSent'=>$sent,'dbAmounts'=>$amounts,
    'deliveriesPerEvent'=>$copies,'dbNotificationIds'=>$inbox],JSON_THROW_ON_ERROR)."\n";
