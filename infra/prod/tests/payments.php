<?php

require '/app/vendor/autoload.php';
use GuzzleHttp\Client;

if (getenv('GATEWAY_URL')!=='http://gateway:8080' || getenv('GATEWAY_PUBLIC_ORIGIN')!=='https://pay.eventhub.test'
    || !is_readable('/run/test-ca') || (int)ini_get('zend.assertions')!==1) exit(2);
$db = new PDO(getenv('DB_DSN'),getenv('DB_USER'),getenv('DB_PASSWORD'));
assert($db->query('SELECT count(*) FROM accounts')->fetchColumn()===0);
$http = new Client(['base_uri'=>'http://http:8080/api/v1/','timeout'=>10,'http_errors'=>false]);
$gateway = new Client(['base_uri'=>getenv('GATEWAY_URL'),'timeout'=>6]);
$email = 'owner@staff.invalid';
$credentials = ['email'=>$email,'password'=>bin2hex(random_bytes(16))];
assert($http->post('accounts',['json'=>$credentials])->getStatusCode()===202);
$token = $db->query('SELECT pending_token FROM accounts')->fetchColumn();
assert($http->post('accounts/confirm-email',['json'=>['token'=>$token]])->getStatusCode()===204);
$login = json_decode((string)$http->post('sessions/token',['json'=>$credentials])->getBody(),true);
$auth = ['Authorization'=>'Bearer '.$login['access_token']];
$event = 'dev-paid-meeting';
$wait = static function (callable $read,int $seconds=30) {
    $end=microtime(true)+$seconds;
    do { if ($result=$read()) return $result; usleep(250000); } while (microtime(true)<$end);
    throw new RuntimeException('Истекло ожидание состояния приёмки.');
};
$wait(fn ()=>$http->get("events/$event/registration-access",['headers'=>$auth])->getStatusCode()===200);
$order = ['headers'=>$auth+['Idempotency-Key'=>'prod-audit'],'json'=>['participants'=>[['name'=>'Заказчик','email'=>$email,'mode'=>'online']]]];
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
$public->post($checkout['confirmationUrl'].'/confirm');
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
