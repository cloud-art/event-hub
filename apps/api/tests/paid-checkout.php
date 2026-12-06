<?php

use App\Content\EventProjection;
use App\Kernel;
use App\Registration\GroupPayment;
use App\Registration\PaidHold;
use GuzzleHttp\Client;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';

if (getenv('PAID_CHECKOUT_TEST') !== '1' || (int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны частный профиль, PAID_CHECKOUT_TEST=1 и -d zend.assertions=1.');
}

function connection(): PDO
{
    return new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
}

function callApi(
    string $event,
    string $action,
    ?string $cookie,
    string $key = '',
    array $rows = [],
    string $origin = 'https://web.invalid',
    array $extra = [],
    string $type = 'application/json',
    ?string $raw = null,
    array $headers = []
): array {
    static $kernel;
    $kernel ??= new Kernel('paid_checkout_test', false);
    $request = Request::create(
        "/api/v1/events/$event/$action",
        $action === 'registration-access' ? 'GET' : 'POST',
        cookies: $cookie === null ? [] : ['__Host-eventhub' => $cookie],
        server: $headers + ['HTTP_ORIGIN' => $origin, 'HTTPS' => 'on', 'CONTENT_TYPE' => $type, 'HTTP_IDEMPOTENCY_KEY' => $key,'HTTP_ACCEPT_LANGUAGE' => 'en'],
        content: $raw ?? json_encode(['participants' => $rows] + $extra, JSON_THROW_ON_ERROR)
    );
    $response = $kernel->handle($request);
    if ($action === 'paid-checkout') {
        assert(!array_diff(['Origin', 'Accept'], $response->getVary()));
    }
    return [$response->getStatusCode(), json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR),
        (int) $response->headers->get('Retry-After')];
}

function people(int $n, string $prefix = 'user'): array
{
    return array_map(fn ($i) => ['name' => "Коллега $i", 'email' => "$prefix$i@example.invalid", 'mode' => 'hall'], range(1, $n));
}

if (($argv[1] ?? '') === 'worker') {
    $schema = getenv('PGAPPNAME');
    assert(preg_match('/^checkout_[a-f0-9]{16}$/D', $schema));
    assert(connection()->query('SELECT current_schemas(false)::text')->fetchColumn() === '{'.$schema.'}');
    echo json_encode(callApi('race', 'paid-checkout', getenv('PAID_CHECKOUT_COOKIE'), 'same', people(2)));
    exit;
}

$schema = 'checkout_'.bin2hex(random_bytes(8));
$dir = sys_get_temp_dir().'/'.$schema;
$db = connection();
$db->exec("CREATE SCHEMA $schema");
$workers = [];
$server = null;
try {
    if (!mkdir($dir, 0700)) {
        throw new RuntimeException('Нет закрытого временного каталога.');
    }
    $ownsDir = true;
    putenv("PGOPTIONS=-c search_path=$schema -c statement_timeout=12000");
    putenv("PGAPPNAME=$schema");
    $db->exec("SET search_path TO $schema");
    assert(connection()->query('SELECT current_schemas(false)::text')->fetchColumn() === '{'.$schema.'}');
    putenv('CONTENT_SOURCE=bitrix');
    putenv('ACCOUNT_WEB_ORIGIN=https://web.invalid');
    putenv('GATEWAY_PUBLIC_ORIGIN=https://pay.invalid');
    putenv('GATEWAY_SECRET=checkout-fixture');
    foreach (['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','PHP_CLI_SERVER_WORKERS'] as $name) {
        putenv($name);
    }
    putenv("PAID_CHECKOUT_TMP=$dir");
    file_put_contents("$dir/mode", 'ok');
    file_put_contents("$dir/posts", '');
    $server = proc_open(
        [PHP_BINARY, '-S', '127.0.0.1:0', __DIR__.'/paid-checkout-gateway.php'],
        [2 => ['pipe', 'w']],
        $pipes
    );
    stream_set_timeout($pipes[2], 5);
    $startup = fgets($pipes[2]);
    if (!$startup || !preg_match('~http://127\.0\.0\.1:(\d+)~', $startup, $port)) {
        throw new RuntimeException('Не запустился частный шлюз.');
    }
    putenv("GATEWAY_URL=http://127.0.0.1:".$port[1]);
    $projection = new EventProjection($db);
    $projection->migrate();
    $events = [];
    foreach (['free','race','short','closed','soon','resume','timeout','expired','wrong','quota'] as $event) {
        $events[] = ['id' => $event, 'published' => true, 'format' => 'onsite', 'title' => 'Занятие',
            'price' => $event === 'free' ? '0' : '12.34', 'hallCapacity' => match ($event) {
                'quota' => 12, 'race' => 3, default => 2
            },
            'registrationOpensAt' => $event === 'closed' ? '2099-01-01T00:00:00Z' : '2000-01-01T00:00:00Z',
            'startsAt' => $event === 'soon' ? gmdate(DATE_ATOM, time() + 900) : '2100-01-01T00:00:00Z'];
    }
    $projection->import($events);
    $cookie = bin2hex(random_bytes(32));
    $owner = $db->query("INSERT INTO accounts(email,password_hash,verified_at)
        VALUES ('owner@example.invalid','unused',now()) RETURNING id")->fetchColumn();
    $db->prepare("INSERT INTO account_sessions(account_id,client,refresh_hash) VALUES (?,'browser',?)")
        ->execute([$owner, hash('sha256', $cookie)]);
    putenv("PAID_CHECKOUT_COOKIE=$cookie");
    $flags = function (bool $paid) use ($db) {
        $features = [];
        foreach (['free-registration-public' => true, 'paid-registration-public' => $paid] as $name => $enabled) {
            $features[] = compact('name', 'enabled') + ['strategies' => [['name' => 'default', 'parameters' => (object) []]]];
        }
        $db->prepare('INSERT INTO registration_flag_snapshot VALUES (true,?) ON CONFLICT(singleton)
            DO UPDATE SET config=excluded.config')->execute([json_encode(['version' => 1, 'features' => $features])]);
    };
    $clearWindow = fn () => $db->exec('DELETE FROM registration_attempts');
    $posts = fn () => file("$dir/posts", FILE_IGNORE_NEW_LINES);
    $state = fn () => [$db->query('SELECT (SELECT count(hold_id) FROM paid_hold_requests),
        (SELECT count(*) FROM seat_allocations),(SELECT count(*) FROM paid_payment_attempts),
        (SELECT count(*) FROM registrations),(SELECT count(*) FROM registration_confirmations)')->fetch(PDO::FETCH_NUM), $posts()];
    $post = fn ($event, $key, $rows) => callApi($event, 'paid-checkout', $cookie, $key, $rows);
    $access = fn ($event) => callApi($event, 'registration-access', $cookie);
    $rows = people(2);
    $flags(false);
    $initial = $state();
    assert(callApi('race', 'registration-access', null)[0] === 401);
    assert(callApi('race', 'paid-checkout', null, 'guest', $rows)[0] === 401);
    assert(callApi('race', 'paid-checkout', $cookie, 'origin', $rows, 'https://other.invalid')[0] === 403);
    assert(array_slice($access('race'), 0, 2) === [403, ['available' => false]]);
    assert($post('race', 'disabled', $rows)[0] === 403);
    assert($state() === $initial);
    assert($access('free')[1] === ['available' => true, 'format' => 'onsite','bookerEmail' => 'owner@example.invalid']);
    [$code, $free] = callApi('free', 'registrations', $cookie, 'free', people(1));
    assert($code === 200 && $free === ['groupId' => $free['groupId'], 'status' => 'confirmed'] && $posts() === []);

    $flags(true);
    [$code, $terms] = $access('race');
    assert($access('closed')[1]['reason'] === 'not_open_yet' && $access('soon')[1]['reason'] === 'closed');
    assert($code === 200 && $terms == ['available' => true, 'format' => 'onsite', 'kind' => 'paid', 'price' => '12.34','bookerEmail' => 'owner@example.invalid']
        && $terms['available'] === true && $terms['price'] === '12.34');
    $clearWindow();
    $before = $state();
    assert($post('race', '', $rows)[0] === 400);
    assert($post('race', 'bad', [['name' => 'Имя', 'email' => 'bad', 'mode' => 'hall']])[0] === 422);
    assert(callApi('race', 'paid-checkout', $cookie, 'spoof', $rows, extra: ['price' => '0'])[0] === 422);
    foreach (['closed','soon'] as $event) {
        assert(array_slice($post($event, 'closed', $rows), 0, 2) === [409, ['error' => 'registration_closed']]);
    }
    [$code, $error, $wait] = $post('race', 'limited', $rows);
    assert($code === 429 && $error['error'] === 'rate_limited' && $wait >= 1 && $wait <= 60);
    assert($state() === $before);
    $clearWindow();
    assert(array_slice(callApi('race', 'paid-checkout', $cookie, 'type', $rows, type: 'text/plain'), 0, 2)
        === [415, ['error' => 'json_required']]);
    assert(array_slice(callApi('race', 'paid-checkout', $cookie, 'json', raw: '{'), 0, 2)
        === [400, ['error' => 'invalid_json']]);
    assert(array_slice($post('unknown', 'missing', $rows), 0, 2) === [404, ['error' => 'not_found']]);
    assert(array_slice($post('short', 'short', people(3)), 0, 2) === [409, ['error' => 'insufficient']]);
    assert($state() === $before);
    $clearWindow();

    // Удерживаем строку до появления обоих независимых запросов, иначе тест мог бы пройти последовательно.
    $db->beginTransaction();
    $db->query("SELECT id FROM events WHERE id='race' FOR UPDATE");
    foreach ([1, 2] as $_) {
        $p = proc_open([PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, 'worker'], [1 => ['pipe','w']], $w);
        $workers[] = [$p, $w[1]];
    }
    $deadline = microtime(true) + 8;
    do {
        $db->query('SELECT pg_stat_clear_snapshot()');
        $waiting = $db->query("SELECT count(*) FROM pg_stat_activity WHERE application_name='$schema' AND wait_event_type='Lock'")->fetchColumn();
        if ($waiting === 2) {
            break;
        }
        usleep(10000);
    } while (microtime(true) < $deadline);
    $db->commit();
    assert($waiting === 2);
    $replies = [];
    foreach ($workers as [$p, $pipe]) {
        $replies[] = json_decode(stream_get_contents($pipe), true, flags: JSON_THROW_ON_ERROR);
        fclose($pipe);
        assert(proc_close($p) === 0);
    }
    $clearWindow();
    [$code, $reply] = $post('race', 'same', $rows);
    $hold = $reply['groupId'];
    assert($code === 200 && $reply['status'] === 'awaiting_payment');
    foreach ($replies as [$code, $r]) {
        assert($r['groupId'] === $hold && (($code === 200 && $r === $reply)
            || ($code === 202 && $r['status'] === 'checking' && !array_key_exists('confirmationUrl', $r))));
    }
    $attempt = $db->query("SELECT h.hold_id,h.expires_at,p.gateway_payment_id,p.request_body,
        h.expires_at-h.reserved_at=interval '15 minutes' AS duration FROM paid_hold_requests h
        JOIN paid_payment_attempts p USING(hold_id) WHERE event_id='race'")->fetchAll(PDO::FETCH_ASSOC);
    assert(count($attempt) === 1 && $attempt[0]['hold_id'] === $hold && $attempt[0]['duration']);
    $id = $attempt[0]['gateway_payment_id'];
    assert($reply['confirmationUrl'] === "https://pay.invalid/pay/$id");
    assert(count(glob("$dir/receipt-*")) === 1 && count($posts()) === 1);
    foreach ($posts() as $line) {
        assert(json_decode($line, true) === [$hold, $attempt[0]['request_body']]);
    }
    $body = json_decode($attempt[0]['request_body'], true);
    assert($body['amount']['value'] === '24.68' && $body['amount']['currency'] === 'RUB'
        && $body['return_url'] === 'https://web.invalid/me/events/race?lang=en');
    $snapshot = $state();
    $kernel = new Kernel('paid_checkout_test', false);
    for ($i = 0;$i < 2;$i++) {
        $read = $kernel->handle(Request::create(
            '/api/v1/me/events/race',
            'GET',
            cookies:['__Host-eventhub' => $cookie],
            server:['HTTP_ORIGIN' => 'https://web.invalid']
        ));
        $personal = json_decode($read->getContent(), true, flags:JSON_THROW_ON_ERROR)['holds'];
        assert(count($personal) === 1 && $personal[0]['id'] === $hold && $personal[0]['amount'] === '24.68');
        assert($personal[0]['status'] === 'awaiting_payment' && $personal[0]['paymentUrl'] === $reply['confirmationUrl']);
    }
    assert($state() === $snapshot);
    assert($db->query("SELECT count(*) FROM seat_allocations a JOIN paid_hold_requests h
        ON a.allocation_key=h.hold_id::text AND a.expires_at=h.expires_at WHERE h.event_id='race'")->fetchColumn() === 2);
    assert($state()[0] === [1, 3, 1, 1, 1]); // Две брони мест плюс одна бесплатная запись.
    $before = $state();
    assert(array_slice($post('race', 'same', people(1)), 0, 2) === [409, ['error' => 'key_conflict']]);
    assert(array_slice($post('race', 'other', people(1, 'USER')), 0, 2) === [409, ['error' => 'duplicate']]);
    assert($state() === $before);
    $holds = new PaidHold($db);
    $holds->reserve('quota', (string) $owner, 'nine', people(9, 'prior'));
    $before = $state();
    assert(array_slice($post('quota', 'eleven', $rows), 0, 2) === [409, ['error' => 'group_limit']]);
    assert($state() === $before);

    // Состояние после остановки процесса между фиксацией брони и началом оплаты.
    $reserved = $holds->reserve('resume', (string) $owner, 'resume', $rows);
    $expires = fn () => $db->query("SELECT expires_at FROM paid_hold_requests WHERE event_id='resume'")->fetchColumn();
    $original = $expires();
    $clearWindow();
    [$code, $r] = callApi(
        'resume',
        'paid-checkout',
        $cookie,
        'resume',
        $rows,
        headers: ['HTTP_ACCEPT' => 'application/vnd.eventhub.checkout+json']
    );
    assert($code === 200 && $r['groupId'] === $reserved && $r['status'] === 'awaiting_payment' && $expires() === $original);
    foreach (['timeout', 'expired'] as $event) {
        $clearWindow();
        file_put_contents("$dir/mode", 'timeout');
        $count = count($posts());
        [$code, $r] = $post($event, 'lost', $rows);
        assert($code === 202 && is_string($r['groupId']) && $r['status'] === 'checking' && !array_key_exists('confirmationUrl', $r));
        $group = $r['groupId'];
        $after = $posts();
        assert(count($after) === $count + 1 && json_decode(end($after), true)[0] === $group);
        [, $paymentId] = json_decode(file_get_contents("$dir/receipt-".hash('sha256', $group)), true);
        file_put_contents("$dir/mode", 'ok');
        assert($post($event, 'lost', $rows) === [$code, $r, 0] && $posts() === $after);
        if ($event === 'expired') {
            $db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '16 minutes',
                expires_at=expires_at-interval '16 minutes' WHERE hold_id=?")->execute([$group]);
            $db->prepare("UPDATE seat_allocations SET expires_at=expires_at-interval '16 minutes' WHERE allocation_key=?")->execute([$group]);
            assert($post($event, 'lost', $rows) === [$code, $r, 0] && $posts() === $after);
        } else {
            $service = new GroupPayment(connection(), new Client(['base_uri' => getenv('GATEWAY_URL')]));
            assert($service->create($event, $group) === $paymentId);
            [$code, $recovered] = $post($event, 'lost', $rows);
            assert($code === 200 && $recovered['groupId'] === $group && $recovered['status'] === 'awaiting_payment'
                && $recovered['confirmationUrl'] === "https://pay.invalid/pay/$paymentId");
            $replayed = $posts();
            assert(count($replayed) === count($after) + 1 && end($replayed) === end($after));
        }
    }
    file_put_contents("$dir/mode", 'wrong-origin');
    [$code, $r] = $post('wrong', 'url', $rows);
    assert($code === 202 && $r['status'] === 'checking' && !array_key_exists('confirmationUrl', $r));
    $token = bin2hex(random_bytes(32));
    $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
        VALUES (?,'token',?,now()+interval '1 hour',?)")->execute([$owner,hash('sha256', $token),hash('sha256', random_bytes(32))]);
    $current = function ($event, $key, $headers, $jar) use ($rows) {
        return array_slice(callApi(
            $event,
            'paid-checkout',
            $jar,
            $key,
            $rows,
            headers: $headers + ['HTTP_ACCEPT' => 'application/vnd.eventhub.checkout+json']
        ), 0, 2);
    };
    $oldPosts = $posts();
    $unknown = $db->query("SELECT hold_id FROM paid_hold_requests WHERE event_id='expired'")->fetchColumn();
    foreach ([[[], $cookie], [['HTTP_AUTHORIZATION' => 'Bearer '.$token], null]] as [$headers, $jar]) {
        $clearWindow();
        assert($current('expired', 'lost', $headers, $jar) === [202, ['groupId' => $unknown, 'status' => 'checking']]);
        assert($current('race', 'same', $headers, $jar) === [200, $reply]);
    }
    $holds->recordDefinitiveNonPayment('race', $hold);
    foreach ([[[], $cookie], [['HTTP_AUTHORIZATION' => 'Bearer '.$token], null]] as [$headers, $jar]) {
        assert($current('race', 'same', $headers, $jar) === [200, ['groupId' => $hold, 'status' => 'canceled']]);
    }
    $clearWindow();
    assert(array_slice($post('race', 'same', $rows), 0, 2) === [202, ['groupId' => $hold, 'status' => 'checking']]);
    // У сохранённого ответа шлюза всё ещё есть ссылка: сама отметка конфликта должна её закрыть.
    $db->prepare("UPDATE paid_payment_attempts SET reconcile_outcome='withdrawal_time_conflict' WHERE hold_id=?")->execute([$reserved]);
    assert($current('resume', 'resume', [], $cookie) === [202, ['groupId' => $reserved, 'status' => 'checking']]);
    assert(array_slice($post('resume', 'resume', $rows), 0, 2) === [202, ['groupId' => $reserved, 'status' => 'checking']]);
    assert($posts() === $oldPosts);
    echo "Проверены допуск, контракт, конкуренция, возобновление и истечение платной команды.\n";
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    foreach ($workers as [$p, $pipe]) {
        if (is_resource($p)) {
            proc_terminate($p);
            proc_close($p);
        }
        if (is_resource($pipe)) {
            fclose($pipe);
        }
    }
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
    if (isset($ownsDir)) {
        foreach (glob("$dir/*") as $file) {
            unlink($file);
        }
        rmdir($dir);
    }
}
