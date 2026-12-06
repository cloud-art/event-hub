<?php

require '/app/vendor/autoload.php';
use GuzzleHttp\Client;

if (getenv('GATEWAY_URL')!=='http://gateway:8080' || getenv('GATEWAY_PUBLIC_ORIGIN')!=='https://pay.eventhub.test'
    || !is_readable('/run/test-ca') || (int)ini_get('zend.assertions')!==1) exit(2);
$db = new PDO(getenv('DB_DSN'),getenv('DB_USER'),getenv('DB_PASSWORD'));
assert($db->query('SELECT count(*) FROM accounts')->fetchColumn()===0);
$site = 'https://eventhub.test';
$http = new Client(['base_uri'=>'https://api.eventhub.test/api/v1/','verify'=>'/run/test-ca',
    'allow_redirects'=>false,'timeout'=>10,'http_errors'=>false]);
$gateway = new Client(['base_uri'=>getenv('GATEWAY_URL'),'timeout'=>6]);
$email = 'owner@staff.invalid';
$account = function (string $address) use ($http,$db) {
    $credentials = ['email'=>$address,'password'=>bin2hex(random_bytes(16))];
    assert($http->post('accounts',['json'=>$credentials])->getStatusCode()===202);
    $query = $db->prepare('SELECT pending_token FROM accounts WHERE email=?');
    $query->execute([$address]);
    assert($http->post('accounts/confirm-email',['json'=>['token'=>$query->fetchColumn()]])->getStatusCode()===204);
    $session = $http->post('sessions/token',['json'=>$credentials]);
    assert($session->getStatusCode()===200 && !$session->hasHeader('Set-Cookie'));
    $login = json_decode((string)$session->getBody(),true,flags:JSON_THROW_ON_ERROR);
    return [$credentials,['Authorization'=>'Bearer '.$login['access_token']]];
};
[$employee,$auth] = $account($email);
[, $ordinary] = $account('participant@example.invalid');
$event = getenv('DEV_PAID_ID') ?: throw new RuntimeException('Не передан ID платной встречи из снимка.');
$wait = static function (callable $read,int $seconds=30) {
    $end=microtime(true)+$seconds;
    do { if ($result=$read()) return $result; usleep(250000); } while (microtime(true)<$end);
    throw new RuntimeException('Истекло ожидание состояния приёмки.');
};
$wait(function () use ($http,$event,$auth) {
    $reply=$http->get("events/$event/registration-access",['headers'=>$auth]);
    return $reply->getStatusCode()===200 && (json_decode((string)$reply->getBody(),true)['available'] ?? false);
});
$browser = ['headers'=>['Origin'=>$site],'cookies'=>new \GuzzleHttp\Cookie\CookieJar()];
assert($http->post('sessions/browser',$browser+['json'=>$employee])->getStatusCode()===204);
assert($http->get("events/$event/registration-access",$browser)->getStatusCode()===200);
assert($http->get("events/$event/registration-access",['headers'=>$ordinary])->getStatusCode()===403);
$order = ['headers'=>$auth+['Idempotency-Key'=>'prod-audit'],'json'=>['participants'=>[['name'=>'Заказчик','email'=>$email,'mode'=>'online']]]];
$denied = $order;
$denied['headers'] = $ordinary+['Idempotency-Key'=>'ordinary'];
$denied['json']['participants'][0]['email']='participant@example.invalid';
assert($http->post("events/$event/paid-checkout",$denied)->getStatusCode()===403);
$override = $order;
$override['json']['return_url']='https://outside.invalid/';
assert($http->post("events/$event/paid-checkout",$override)->getStatusCode()===422);
assert($db->query('SELECT count(*) FROM paid_hold_requests')->fetchColumn()===0);
$response = $http->post("events/$event/paid-checkout",$order);
assert($response->getStatusCode()===202,(string)$response->getBody());
$gateway->put('/_admin/chaos',['json'=>['timeout_rate'=>0]]);
$db->exec('UPDATE paid_payment_attempts SET reconcile_after=now()');
$wait(fn ()=>$db->query('SELECT gateway_payment_id FROM paid_payment_attempts')->fetchColumn());
$checkout = json_decode((string)$http->post("events/$event/paid-checkout",$order)->getBody(),true);
$payment = $db->query('SELECT gateway_payment_id FROM paid_payment_attempts')->fetchColumn();
assert($checkout['confirmationUrl']==="https://pay.eventhub.test/pay/$payment");
$public = new Client(['verify'=>'/run/test-ca','timeout'=>5,'allow_redirects'=>false]);
$page = $public->get($checkout['confirmationUrl']);
assert($page->getStatusCode()===200 && str_contains((string)$page->getBody(),"/pay/$payment/confirm"));
$back = $public->post($checkout['confirmationUrl'].'/confirm');
assert($back->getStatusCode()===303 && $back->getHeaderLine('Location')==="$site/me/events/$event");
$wait(fn ()=>$db->query('SELECT count(*) FROM registrations')->fetchColumn()===1);
$wait(function () use ($gateway) {
    $deliveries = json_decode((string)$gateway->get('/_admin/deliveries')->getBody(),true);
    return count($deliveries)===2 && count(array_unique(array_column($deliveries,'event_id')))===1
        && array_column($deliveries,'status')===[204,204];
});
$seat = $db->query('SELECT id FROM registrations')->fetchColumn();
assert($http->delete("me/events/$event/registrations/$seat",['headers'=>$auth])->getStatusCode()===204);
$wait(fn ()=>$db->query('SELECT mail_sent_at FROM payment_refunds')->fetchColumn());
$state = json_decode((string)$gateway->get('/_admin/state')->getBody(),true);
assert(count($state['payments'])===1 && count($state['refunds'])===1);
echo "Штатный профиль: таймаут создания, сверка, публичная HTTPS-страница, два уведомления, одна запись и один возврат с письмом.\n";
