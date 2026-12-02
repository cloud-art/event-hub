<?php

use App\Content\EventProjection;
use App\Content\EventBatch;
use App\Kernel;
use App\Organizer\Participants;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ORGANIZER_TEST') !== 'isolated' || ini_get('zend.assertions') != 1) exit(2);
$db = new PDO(getenv('DB_DSN'),getenv('DB_USER'),getenv('DB_PASSWORD'));
$service = new Participants($db);
$kernel = new Kernel('test',false);
$base = '/api/v1/organizer/events';
$event = $base.'/print-studio';
function request(string $path,int $user=1,string $method='GET',int $expect=200) {
    global $kernel;
    $r = Request::create($path,$method,server:['HTTP_AUTHORIZATION'=>'Bearer '.hash('sha256','test-'.$user)]);
    $response = $kernel->handle($r);
    if ($response->getStatusCode() !== $expect) throw new RuntimeException("$method $path: ".$response->getStatusCode()." вместо $expect");
    $body = $response->getContent();
    return str_contains($response->headers->get('Content-Type'), 'json') ? json_decode($body,true,flags:JSON_THROW_ON_ERROR) : $body;
}
switch ($argv[1]) {
case 'init':
    (new EventProjection($db))->migrate();
    if ((int)$db->query('SELECT count(*) FROM accounts')->fetchColumn()) exit(2);
    foreach ([1,2,3,4] as $i) {
        $id = $db->query("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('staff$i@example.invalid','-',now()) RETURNING id")->fetchColumn();
        assert($id == $i);
        $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
            VALUES (?,'token',?,now()+interval '1 hour',?)")->execute([$i,hash('sha256',hash('sha256','test-'.$i)),hash('sha256','refresh'.$i)]);
    }
    $db->exec("INSERT INTO staff_roles VALUES (1,'organizer'),(2,'organizer'),(3,'admin')");
    break;
case 'export':
    assert(!array_key_exists('organizerId',(new EventProjection($db))->find('print-studio')));
    assert(count(request($base)['events']) === 1);
    request($event.'/participants',2,'GET',403);
    request($event.'/participants',4,'GET',403);
    assert(count(request($base,3)['events']) >= 3);
    $group = $db->query("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
        VALUES ('print-studio','1','test','test') RETURNING id")->fetchColumn();
    $db->prepare("INSERT INTO registrations(group_id,name,email,mode,registered_at,cancelled_at)
        SELECT ?,CASE WHEN n=1 THEN 'Анна; \"А\"' ELSE 'Имя' END,n||'@example.invalid','hall',
            '2026-03-19 10:00:00Z', CASE WHEN n=15000 THEN now() END FROM generate_series(1,15000) n")->execute([$group]);
    $list = request($event.'/participants');
    assert(count($list['participants'])===100 && $list['hasMore']);
    assert(count(request($event.'/participants?offset=14990')['participants'])===9);
    $job = request($event.'/exports?includeCancelled=1',1,'POST',202);
    assert($job['state']==='queued');
    assert($service->prepareNext());
    $url=$event.'/exports/'.$job['id'];
    assert(request($url)['state']==='ready');
    request($url.'/file',3,'GET',404);
    $csv=request($url.'/file');
    assert(request($url.'/file')===$csv && str_starts_with($csv,"\xEF\xBB\xBFИмя;"));
    assert(substr_count($csv,"\r\n")===15001 && str_contains($csv,'"Анна; ""А"""') && str_contains($csv,';Отменена;19.03'));
    assert((int)$db->query("SELECT count(*) FROM participant_audit WHERE action='file.issued'
        AND account_id=1 AND event_id='print-studio' AND file_id IS NOT NULL AND occurred_at IS NOT NULL")->fetchColumn()===2);
    request($event.'/exports',1,'POST',202);
    break;
case 'replaced':
    $id=$db->query("SELECT id FROM participant_exports WHERE state='ready'")->fetchColumn();
    $response=request($event.'/exports/'.$id.'/file',1,'GET',403);
    assert($response===['error'=>'forbidden']);
    request($event.'/participants',1,'GET',403);
    request($event.'/participants',2);
    assert($service->prepareNext());
    assert((int)$db->query("SELECT count(*) FROM participant_exports WHERE state='denied'")->fetchColumn()===1);
    break;
case 'revoked':
    request($event.'/participants',2,'GET',403);
    request($event.'/participants',3);
    $db->exec("DELETE FROM staff_roles WHERE role='admin'");
    request($event.'/participants',3,'GET',403);
    break;
case 'freshness':
    $snapshot = EventBatch::parse(file_get_contents('http://export:8090/events'));
    $projection = new EventProjection($db);
    $now = $db->query('SELECT clock_timestamp()')->fetchColumn();
    $snapshot['print-studio']['organizerId']='1';
    $projection->import($snapshot,$now);
    $projection->import($snapshot,$now);
    assert(count(request($base)['events'])===1);
    foreach ($snapshot as &$row) --$row['assignmentVersion'];
    unset($row);
    $snapshot['print-studio']['organizerId']='2';
    $projection->import($snapshot,$now);
    request($event.'/participants',2,'GET',403);
    request($event.'/participants');
    $db->exec("UPDATE organizer_source SET checked_at=now()-interval '61 seconds'");
    request($event.'/participants',1,'GET',403);
    $id=$db->query("SELECT id FROM participant_exports WHERE state='ready'")->fetchColumn();
    request($event.'/exports/'.$id.'/file',1,'GET',403);
    break;
case 'unknown':
    assert($db->query('SELECT checked_at IS NULL FROM organizer_source')->fetchColumn());
    request($event.'/participants',1,'GET',403);
    break;
case 'overflow':
    $db->exec("INSERT INTO registrations(group_id,name,email,mode) SELECT id,'Лишняя строка','extra@example.invalid','hall'
        FROM registration_groups WHERE command_key='test'");
    request($event.'/exports?includeCancelled=1',2,'POST',202);
    break;
case 'overflow-result':
    $failed=$db->query("SELECT id FROM participant_exports WHERE account_id=2 AND state='failed' AND csv IS NULL")->fetchColumn();
    assert($failed);
    request($event.'/exports/'.$failed.'/file',2,'GET',409);
    break;
case 'wait-ready':
case 'wait-denied':
    $job=$db->query("SELECT id FROM participant_exports WHERE state='ready' AND account_id=1")->fetchColumn();
    $deadline=time()+55;
    do {
        $allowed=(bool)$service->events(1,'print-studio');
        if ($allowed === ($argv[1]==='wait-ready')) break;
        usleep(250000);
    } while (time()<$deadline);
    request($event.'/exports/'.$job.'/file',1,'GET',$argv[1]==='wait-ready' ? 200 : 403);
    break;
default: exit(2);
}
echo $argv[1].": OK\n";
