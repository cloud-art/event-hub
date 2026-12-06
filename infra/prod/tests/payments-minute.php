<?php
use App\Organizer\Participants;
use GuzzleHttp\Client;

require '/app/vendor/autoload.php';
if (ini_get('zend.assertions') != 1 || getenv('GATEWAY_URL') !== 'http://gateway:8080') exit(2);
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$api = new Client(['base_uri'=>'https://api.eventhub.test/api/v1/', 'verify'=>'/run/test-ca',
    'http_errors'=>false, 'allow_redirects'=>false, 'timeout'=>3]);
$sessions = [];
foreach (['owner@staff.invalid'=>'organizer','participant@example.invalid'=>'admin'] as $email=>$role) {
    $select=$db->prepare('SELECT id FROM accounts WHERE email=? AND verified_at IS NOT NULL');
    $select->execute([$email]);
    $id=$select->fetchColumn();
    assert($id);
    if ($role==='organizer') $organizer=(string)$id;
    $db->prepare('INSERT INTO staff_roles VALUES (?,?)')->execute([$id,$role]);
    $token=bin2hex(random_bytes(32));
    $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
        VALUES (?,'token',?,now()+interval '5 minutes',?)")->execute([$id,hash('sha256',$token),bin2hex(random_bytes(32))]);
    $sessions[$role]=['headers'=>['Authorization'=>'Bearer '.$token]];
}
$rows=json_decode(file_get_contents('/fixture/events'),true,flags:JSON_THROW_ON_ERROR);
$publish=function (?string $assignment) use (&$rows) {
    foreach ($rows as &$row) {
        ++$row['assignmentVersion'];
        if ($row['id']==='print-studio') $row['organizerId']=$assignment;
    }
    file_put_contents('/fixture/next',json_encode($rows,JSON_THROW_ON_ERROR));
    chmod('/fixture/next',0644);
    rename('/fixture/next','/fixture/phase');
};
$base='organizer/events/print-studio';
$list="$base/participants";
$get=fn ($url,$role='organizer')=>$api->get($url,$sessions[$role])->getStatusCode();
$until=function (callable $condition,int $start) {
    do {
        if ($condition()) {
            $ms=(hrtime(true)-$start)/1e6;
            assert($ms<=60000,"Превышена минута: $ms мс");
            return $ms;
        }
        usleep(200000);
    } while (hrtime(true)-$start<60000000000);
    throw new RuntimeException('Оба ожидаемых ответа не получены за минуту.');
};
$publish($organizer);
$until(fn ()=>$get($list)===200,hrtime(true));
$job=$api->post("$base/exports",$sessions['organizer']);
assert($job->getStatusCode()===202);
$jobId=json_decode((string)$job->getBody(),true,flags:JSON_THROW_ON_ERROR)['id'];
assert((new Participants($db))->prepareNext());
$file="$base/exports/$jobId/file";
$csv=$api->get($file,$sessions['organizer']);
assert($csv->getStatusCode()===200 && str_starts_with((string)$csv->getBody(),"\xEF\xBB\xBF"));
$start=hrtime(true);
$publish(null);
$ms=$until(fn ()=>$get($list)===403 && $get($file)===403,$start);
assert($get($list,'admin')===200);
printf("От смены копии экспорта до HTTP 403 списка и ранее созданного файла: %.1f мс; администратор: 200.\n",$ms);
