<?php

use App\Content\EventProjection;
use App\Content\EventBatch;
use App\Kernel;
use App\Organizer\Participants;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ORGANIZER_TEST') !== 'isolated' || ini_get('zend.assertions') != 1) {
    exit(2);
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$service = new Participants($db);
$kernel = new Kernel('test', false);
$base = '/api/v1/organizer/events';
$event = $base.'/print-studio';
function request(string $path, int $user = 1, string $method = 'GET', int $expect = 200)
{
    global $kernel;
    $r = Request::create($path, $method, server:['HTTP_AUTHORIZATION' => 'Bearer '.hash('sha256', 'test-'.$user)]);
    $response = $kernel->handle($r);
    if ($response->getStatusCode() !== $expect) {
        throw new RuntimeException($method.' '.parse_url($path, PHP_URL_PATH).': '.$response->getStatusCode()." вместо $expect");
    }
    $body = $response->getContent();
    return str_contains($response->headers->get('Content-Type'), 'json') ? json_decode($body, true, flags:JSON_THROW_ON_ERROR) : $body;
}
switch ($argv[1] ?? '') {
    case 'live-import':
        assert(request($event.'/participants')['total'] === 0);
        assert(request($event.'/exports/'.$argv[2].'/file') === 'test-csv');
        break;
    case 'init':
        (new EventProjection($db))->migrate();
        if ((int)$db->query('SELECT count(*) FROM accounts')->fetchColumn()) {
            exit(2);
        }
        foreach ([1,2,3,4] as $i) {
            $id = $db->query("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('staff$i@example.invalid','-',now()) RETURNING id")->fetchColumn();
            assert($id == $i);
            $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
            VALUES (?,'token',?,now()+interval '1 hour',?)")->execute([$i,hash('sha256', hash('sha256', 'test-'.$i)),hash('sha256', 'refresh'.$i)]);
        }
        $db->exec("INSERT INTO staff_roles VALUES (1,'organizer'),(2,'organizer'),(3,'admin')");
        break;
    case 'archive-access':
        // Запуск после init в отдельной БД, без запущенного импортёра.
        $projection = new EventProjection($db);
        $card = ['id' => 'archive', 'published' => true, 'title' => 'Архив', 'timezone' => 'UTC',
            'startsAt' => '2100-01-01T10:00:00+00:00', 'organizerId' => '1'];
        $other = ['id' => 'other', 'organizerId' => null] + $card;
        $snapshot = function (array $cards, int $version) use ($db, $projection) {
            $projection->import(
                array_map(fn ($c) => ['assignmentVersion' => $version] + $c, $cards),
                $db->query('SELECT clock_timestamp()')->fetchColumn()
            );
        };
        $snapshot([$card, $other], 1);
        $group = $db->query("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
            VALUES ('archive','4','archive','test') RETURNING id")->fetchColumn();
        $seat = $db->prepare("INSERT INTO registrations(group_id,name,email,mode) VALUES (?,'Имя','member@example.invalid','hall') RETURNING id");
        $seat->execute([$group]);
        $registration = $seat->fetchColumn();
        $path = $base.'/archive';
        foreach ([1, 3] as $user) {
            assert(request($path.'/participants', $user)['total'] === 1);
            $job = request($path.'/exports', $user, 'POST', 202);
            assert($service->prepareNext());
            $files[$user] = $path.'/exports/'.$job['id'].'/file';
            assert(str_contains(request($files[$user], $user), 'member@example.invalid'));
        }
        $deny = function ($user) use ($path, $files, $registration, $db) {
            foreach ([[$path.'/participants','GET'], [$files[$user],'GET'], [$path.'/exports','POST'],
                [$path.'/registrations/'.$registration,'DELETE']] as [$uri,$method]) {
                assert(request($uri, $user, $method, 403) === ['error' => 'forbidden']);
            }
            $check = $db->prepare('SELECT count(*) FROM registrations WHERE id=? AND cancelled_at IS NULL');
            $check->execute([$registration]);
            assert((int)$check->fetchColumn() === 1);
        };
        $snapshot([$other], 2);
        foreach ([1,3] as $user) {
            assert(!in_array('archive', array_column(request($base, $user)['events'], 'id'), true));
            $deny($user);
        }
        $snapshot([$card, $other], 3);
        $db->exec('UPDATE organizer_source SET checked_at=NULL');
        foreach ([1,3] as $user) {
            $deny($user);
        }
        $snapshot([$card, $other], 4);
        $db->exec('DELETE FROM staff_roles WHERE account_id IN (1,3)');
        foreach ([1,3] as $user) {
            $deny($user);
        }
        break;
    case 'export':
        assert(request('/api/v1/me/navigation', 4) === ['organizer' => false,'identity' => ['email' => 'staff4@example.invalid']]);
        assert(!array_key_exists('organizerId', (new EventProjection($db))->find('print-studio')));
        assert(count(request($base)['events']) === 1);
        $summary = request($base)['events'][0]['summary'];
        $content = (new EventProjection($db))->find('print-studio');
        assert($summary['occupied'] === 0);
        foreach (['startsAt','timezone','format','city','venue','theme'] as $key) {
            assert(($summary[$key] ?? null) === ($content[$key] ?? null));
        }
        request($event.'/participants', 2, 'GET', 403);
        request($event.'/participants', 4, 'GET', 403);
        assert(count(request($base, 3)['events']) >= 3);
        $group = $db->query("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
        VALUES ('print-studio','1','test','test') RETURNING id")->fetchColumn();
        $db->prepare("INSERT INTO registrations(group_id,name,email,mode,registered_at,cancelled_at)
        SELECT ?,CASE WHEN n=1 THEN 'Анна; \"А\"' WHEN n BETWEEN 201 AND 336 OR n=15000 THEN 'Поиск' ELSE 'Имя' END,
            CASE WHEN n=336 THEN 'End%_136@Example.invalid' ELSE n||'@example.invalid' END,'hall',
            timestamptz '2026-03-19 10:00:00Z' + n * interval '1 millisecond',
            CASE WHEN n=15000 THEN now() END FROM generate_series(1,15000) n")->execute([$group]);
        $other = $db->query("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
        SELECT id,'1','other','other' FROM events WHERE id<>'print-studio' ORDER BY id LIMIT 1 RETURNING id")->fetchColumn();
        assert($other !== false);
        $db->prepare("INSERT INTO registrations(group_id,name,email,mode) VALUES (?,'Поиск','other@example.invalid','hall')")->execute([$other]);
        $list = request($event.'/participants');
        assert(count($list['participants']) === 100 && $list['hasMore']);
        assert(count(request($event.'/participants?offset=14990')['participants']) === 9);
        $job = request($event.'/exports?includeCancelled=1', 1, 'POST', 202);
        assert($job['state'] === 'queued');
        assert($service->prepareNext());
        $url = $event.'/exports/'.$job['id'];
        assert(request($url)['state'] === 'ready');
        request($url.'/file', 3, 'GET', 404);
        $csv = request($url.'/file');
        assert(request($url.'/file') === $csv && str_starts_with($csv, "\xEF\xBB\xBFИмя;"));
        assert(substr_count($csv, "\r\n") === 15001 && str_contains($csv, '"Анна; ""А"""') && str_contains($csv, ';Отменена;19.03'));
        assert((int)$db->query("SELECT count(*) FROM participant_audit WHERE action='file.issued'
        AND account_id=1 AND event_id='print-studio' AND file_id IS NOT NULL AND occurred_at IS NOT NULL")->fetchColumn() === 2);
        assert(request($event.'/participants?q=%20%20') === $list);
        $search = '?q='.rawurlencode('  оИС  ');
        $first = request($event.'/participants'.$search);
        $second = request($event.'/participants'.$search.'&offset=100');
        assert(count($first['participants']) === 100 && $first['hasMore']);
        assert(count($second['participants']) === 36 && !$second['hasMore']);
        assert(request($event.'/participants'.$search.'&offset=35')['hasMore']);
        assert(!request($event.'/participants'.$search.'&offset=36')['hasMore']);
        assert(count(request($event.'/participants'.$search.'&includeCancelled=1&offset=100')['participants']) === 37);
        $emails = array_column([...$first['participants'],...$second['participants']], 'email');
        assert($emails === [...array_map(fn ($n) => "$n@example.invalid", range(201, 335)),'End%_136@Example.invalid']);
        $job = request($event.'/exports'.$search, 1, 'POST', 202);
        $saved = $db->prepare('SELECT search_query FROM participant_exports WHERE id=?');
        $saved->execute([$job['id']]);
        assert($saved->fetchColumn() === 'оИС');
        foreach (['%','_','d%_136@EXAMPLE'] as $literal) {
            $result = request($event.'/participants?q='.rawurlencode($literal));
            assert(array_column($result['participants'], 'email') === ['End%_136@Example.invalid'] && !$result['hasMore']);
        }
        assert(request($event.'/participants?q=absent') === ['participants' => [],'hasMore' => false,'total' => 0]);
        assert($first['total'] === 136 && $second['total'] === 136);
        foreach ([0,100,200] as $offset) {
            $page = request($event.'/participants'.$search.'&includeCancelled=1&offset='.$offset);
            assert($page['total'] === 137 && $page['cancelledTotal'] === 1);
        }
        request($event.'/participants?q%5B%5D=x', 1, 'GET', 400);
        request($event.'/participants'.$search, 2, 'GET', 403);
        request($event.'/exports'.$search, 2, 'POST', 403);
        assert($service->prepareNext());
        $csv = request($event.'/exports/'.$job['id'].'/file');
        $lines = explode("\r\n", rtrim($csv, "\r\n"));
        array_shift($lines);
        assert(array_map(fn ($line) => str_getcsv($line, ';', '"', '')[1], $lines) === $emails);
        $job = request($event.'/exports'.$search.'&includeCancelled=1', 1, 'POST', 202);
        assert($service->prepareNext());
        $csv = request($event.'/exports/'.$job['id'].'/file');
        assert(substr_count($csv, "\r\n") === 138 && str_contains($csv, '15000@example.invalid;Отменена;'));

        $legacy = $db->query("INSERT INTO participant_exports(event_id,account_id,include_cancelled)
        VALUES ('print-studio',1,false) RETURNING id")->fetchColumn();
        assert($service->prepareNext());
        assert(substr_count(request($event.'/exports/'.$legacy.'/file'), "\r\n") === 15000);
        request($event.'/exports'.$search.'&includeCancelled=1', 1, 'POST', 202);
        break;
    case 'snapshot':
        // Контент берём из реальной выгрузки; смена назначения моделируется только в изолированном тесте.
        $snapshot = EventBatch::parse(stream_get_contents(STDIN));
        foreach ($snapshot as &$item) {
            $item['organizerId'] = $item['id'] === 'print-studio' ? ($argv[2] ?: null) : null;
            $item['assignmentVersion'] = (int)$argv[3];
        }
        unset($item);
        (new EventProjection($db))->import($snapshot, $db->query('SELECT clock_timestamp()')->fetchColumn());
        break;
    case 'replaced':
        $id = $db->query("SELECT id FROM participant_exports WHERE state='ready' AND search_query IS NOT NULL")->fetchColumn();
        $response = request($event.'/exports/'.$id.'/file', 1, 'GET', 403);
        assert($response === ['error' => 'forbidden']);
        request($event.'/participants', 1, 'GET', 403);
        request($event.'/participants', 2);
        assert($service->prepareNext());
        assert((int)$db->query("SELECT count(*) FROM participant_exports WHERE state='denied' AND search_query IS NOT NULL
        AND include_cancelled AND csv IS NULL")->fetchColumn() === 1);
        break;
    case 'revoked':
        request($event.'/participants', 2, 'GET', 403);
        request($event.'/participants', 3);
        $db->exec("DELETE FROM staff_roles WHERE role='admin'");
        request($event.'/participants', 3, 'GET', 403);
        break;
    case 'freshness':
        $snapshot = EventBatch::parse(file_get_contents('http://export:8090/events'));
        $projection = new EventProjection($db);
        $now = $db->query('SELECT clock_timestamp()')->fetchColumn();
        $snapshot['print-studio']['organizerId'] = '1';
        $projection->import($snapshot, $now);
        $projection->import($snapshot, $now);
        assert(count(request($base)['events']) === 1);
        foreach ($snapshot as &$row) {
            --$row['assignmentVersion'];
        }
        unset($row);
        $snapshot['print-studio']['organizerId'] = '2';
        $projection->import($snapshot, $now);
        request($event.'/participants', 2, 'GET', 403);
        request($event.'/participants');
        $db->exec("UPDATE organizer_source SET checked_at=now()-interval '61 seconds'");
        request($event.'/participants', 1, 'GET', 403);
        $id = $db->query("SELECT id FROM participant_exports WHERE state='ready'")->fetchColumn();
        request($event.'/exports/'.$id.'/file', 1, 'GET', 403);
        break;
    case 'unknown':
        assert($db->query('SELECT checked_at IS NULL FROM organizer_source')->fetchColumn());
        request($event.'/participants', 1, 'GET', 403);
        break;
    case 'overflow':
        $db->exec("INSERT INTO registrations(group_id,name,email,mode) SELECT id,'Лишняя строка','extra@example.invalid','hall'
        FROM registration_groups WHERE command_key='test'");
        request($event.'/exports?includeCancelled=1', 2, 'POST', 202);
        break;
    case 'overflow-result':
        $failed = $db->query("SELECT id FROM participant_exports WHERE account_id=2 AND state='failed' AND csv IS NULL")->fetchColumn();
        assert($failed);
        request($event.'/exports/'.$failed.'/file', 2, 'GET', 409);
        break;
    case 'wait-ready':
    case 'wait-denied':
        $job = $db->query("SELECT id FROM participant_exports WHERE state='ready' AND account_id=1")->fetchColumn();
        $deadline = time() + 55;
        do {
            $allowed = (bool)$service->events(1, 'print-studio');
            if ($allowed === ($argv[1] === 'wait-ready')) {
                break;
            }
            usleep(250000);
        } while (time() < $deadline);
        request($event.'/exports/'.$job.'/file', 1, 'GET', $argv[1] === 'wait-ready' ? 200 : 403);
        break;
    default: exit(2);
}
echo $argv[1].": OK\n";
