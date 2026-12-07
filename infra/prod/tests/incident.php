<?php
use App\Content\{EventBatch, EventProjection};
use App\Registration\{GroupPayment, HoldWithdrawalController, PaidHold, PaymentNotifications,
    PaymentRefunds, RegistrationCancellationController};
use GuzzleHttp\Client;
use Symfony\Component\HttpFoundation\Request;

require '/app/vendor/autoload.php';
// Контроллеры получают зависимости из контейнера ядра (refactor-api-payments-module); новое ядро на вызов — своё соединение.
// Код смонтирован только для чтения, поэтому кеш контейнера — во временном каталоге контейнера упражнения.
function controller(string $class): object { $_SERVER['APP_CACHE_DIR'] ??= sys_get_temp_dir().'/eventhub-exercise-cache'; $kernel = new App\Kernel('test', false); $kernel->boot(); return $kernel->getContainer()->get($class); }
assert_options(ASSERT_EXCEPTION, 1);
if ((int)ini_get('zend.assertions') !== 1 || getenv('DB_DSN') !== 'pgsql:host=db;dbname=exercise') exit(2);
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'));
$base = ['base_uri'=>'http://gateway:8080', 'timeout'=>5, 'auth'=>['eventhub-shop',getenv('GATEWAY_SECRET')]];
$gateway = new Client($base);
function body($r) { return json_decode((string)$r->getBody(), true, flags:JSON_THROW_ON_ERROR); }
function aliasId($v) { return $v === null ? null : substr(hash('sha256',$v),0,16); }
function output($v) { echo json_encode($v, JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE),"\n"; }
if ($argv[1] === 'snapshot') {
    $db->exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    $queries = [
        'брони'=>"SELECT hold_id, reserved_at,expires_at,withdrawal_requested_at,unit_price FROM paid_hold_requests",
        'попытки'=>"SELECT hold_id,gateway_payment_id,captured_at,nonpayment_confirmed_at,reconcile_after,
            request_body::json->'amount'->>'value' AS rub FROM paid_payment_attempts",
        'места'=>"SELECT allocation_key AS hold_id,participant AS participant_id,mode,expires_at FROM seat_allocations",
        'записи'=>"SELECT id AS registration_id,group_id AS hold_id,email AS participant_id,cancelled_at FROM registrations",
        'возвраты'=>"SELECT payment_id,registration_id,review_required,available_at,refund_id,
            request_body::json->'amount'->>'value' AS rub FROM payment_refunds",
    ];
    $app=[];
    foreach ($queries as $name=>$sql) {
        $rows=$db->query($sql.' ORDER BY 1,2')->fetchAll(PDO::FETCH_ASSOC);
        foreach ($rows as &$row) foreach ($row as $k=>&$v) if (str_ends_with($k,'_id')) $v=aliasId($v);
        unset($row,$v);
        $app[$name]=$rows;
    }
    $db->commit();
    $s=body($gateway->get('/_admin/state'));
    $external=['платежи'=>[], 'возвраты'=>[]];
    foreach ($s['payments'] as $p) $external['платежи'][]=['hold_id'=>aliasId($p['metadata']['order_id']),
        'payment_id'=>aliasId($p['id']), 'status'=>$p['status'],'amount_minor'=>$p['amount'],'refunded_minor'=>$p['refunded']];
    foreach ($s['refunds'] as $r) $external['возвраты'][]=['payment_id'=>aliasId($r['payment_id']),
        'refund_id'=>aliasId($r['id']), 'amount_minor'=>$r['amount'],'status'=>$r['status']];
    output(['utc'=>gmdate('c'),'Symfony'=>$app,'шлюз'=>$external]);
    exit;
}
assert($argv[1]==='stage' && !$db->query('SELECT count(*) FROM events')->fetchColumn());
$event='print-studio';
$e=EventBatch::parse(file_get_contents('/events.json'))[$event];
(new EventProjection($db))->import([$event=>array_replace($e,['format'=>'onsite','price'=>'2.50','hallCapacity'=>10,
    'registrationOpensAt'=>'2000-01-01T00:00:00Z','startsAt'=>'2100-01-01T00:00:00Z'])]);
$payer=$db->query("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('owner@example.invalid','-',now()) RETURNING id")->fetchColumn();
$token=bin2hex(random_bytes(32));
$db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
    VALUES (?,'token',?,now()+interval '15 minutes',?)")->execute([$payer,hash('sha256',$token),bin2hex(random_bytes(32))]);
$request=fn()=>Request::create('/','DELETE',server:['HTTP_AUTHORIZATION'=>'Bearer '.$token]);
$reserve=fn($n)=>(new PaidHold($db))->reserve($event,(string)$payer,(string)$n,[
    ['name'=>'Участник','email'=>"u$n@example.invalid",'mode'=>'hall']]);
$group=new GroupPayment($db,$gateway);
$chaos=fn($v)=>$gateway->put('/_admin/chaos',['json'=>$v]);
$facts=[];
foreach (['завершён','остановлен','временная ошибка'] as $i=>$name) {
    $hold=$reserve($i);
    $payment=$group->create($event,$hold);
    $gateway->post("/v1/test/payments/$payment/succeed");
    $object=body($gateway->get("/v1/payments/$payment"));
    $db->beginTransaction();
    assert((new PaymentNotifications($db))->applyStatus('payment.succeeded',$object)==='confirmed');
    $db->commit();
    $find=$db->prepare('SELECT id FROM registrations WHERE group_id=?');
    $find->execute([$hold]);
    assert(controller(RegistrationCancellationController::class)->cancel($request(),$event,$find->fetchColumn())->getStatusCode()===204);
    if ($i===2) $chaos(['error_rate'=>1]);
    $reply=null;
    $client=new Client(['auth'=>['eventhub-shop',$i===1 ? 'incorrect' : getenv('GATEWAY_SECRET')],
        'on_stats'=>function($stats) use (&$reply) {
            $r=$stats->getResponse();
            $reply=['http'=>$r?->getStatusCode(),'код'=>$r ? (body($r)['error']??null) : null];
        }]+$base);
    assert((new PaymentRefunds($db,$client,new App\Registration\RegistrationMail()))->processNext());
    assert(in_array($reply['http'],[[200],[401],[500,503]][$i],true));
    $facts[$name]=['hold_id'=>aliasId($hold),'ответ'=>$reply,'utc'=>gmdate('c')];
}
$chaos(['error_rate'=>0,'timeout_rate'=>1]);
foreach (['отозвана','доступна сверке'] as $i=>$name) {
    $hold=$reserve(3+$i);
    try { $group->create($event,$hold); throw new RuntimeException('Ожидался таймаут'); }
    catch (DomainException $e) { assert($e->getMessage()==='payment_result_unknown' && $e->getPrevious()!==null); }
    if (!$i) {
        $controller = controller(HoldWithdrawalController::class);
        $challenge = $controller->withdraw($request(), $event, $hold);
        assert($challenge->getStatusCode() === 409 && json_decode($challenge->getContent(), true) === [
            'error' => 'paid_outcome_confirmation_required', 'requiredPaidOutcome' => 'cancel_full_refund',
        ]);
        $accepted = $request();
        $accepted->query->set('acceptedPaidOutcome', 'cancel_full_refund');
        assert($controller->withdraw($accepted, $event, $hold)->getStatusCode() === 202);
    }
    $facts[$name]=['hold_id'=>aliasId($hold),'utc'=>gmdate('c')];
}
$facts['без попытки']=['hold_id'=>aliasId($reserve(5)),'utc'=>gmdate('c')];
$chaos(['timeout_rate'=>0]);
output($facts);
