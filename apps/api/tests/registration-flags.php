<?php

// Только отдельный пустой стенд: тест создаёт флаги в проекте default.
use App\Kernel;
use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\RegistrationFlags;
use GuzzleHttp\Client;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'flags_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
$server = null;
try {
    putenv("PGOPTIONS=-c search_path=$schema");
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    // Изолированный пример входного пакета Битрикса, обработанный штатным импортом.
    $projection->import(EventBatch::parse(json_encode([[
        'id' => 'example', 'published' => true, 'title' => 'Встреча', 'city' => 'Москва', 'venue' => 'Зал',
        'description' => 'Проверка допуска', 'timezone' => 'Europe/Moscow', 'program' => [], 'speakers' => [],
        'startsAt' => '2100-01-01T12:00:00+03:00', 'registrationOpensAt' => '2000-01-01T12:00:00+03:00',
        'price' => '0', 'format' => 'onsite', 'hallCapacity' => 2,
    ]], JSON_THROW_ON_ERROR)));
    $server = proc_open([PHP_BINARY, '-S', '127.0.0.1:8091', '-t', 'public', 'public/index.php'], [], $pipes);
    $api = new Client(['base_uri' => 'http://127.0.0.1:8091/api/v1/', 'timeout' => 5, 'http_errors' => false]);
    $deadline = microtime(true) + 5;
    do {
        try {
            if ($api->get('events/example')->getStatusCode() === 200) {
                break;
            }
        } catch (\GuzzleHttp\Exception\ConnectException) {
        }
        usleep(50000);
    } while (microtime(true) < $deadline);
    $state = static function () use ($db, $api) {
        $availability = $api->get('events/example/availability');
        assert($availability->getStatusCode() === 200);
        return [...$db->query('SELECT (SELECT count(*) FROM registration_groups), (SELECT count(*) FROM registrations),
            (SELECT count(*) FROM seat_allocations), (SELECT count(*) FROM registration_confirmations)')->fetch(PDO::FETCH_NUM),
            json_decode((string) $availability->getBody(), true, flags: JSON_THROW_ON_ERROR)['remaining']];
    };
    assert($state() === [0, 0, 0, 0, 2]);
    $flags = new RegistrationFlags($db);
    $url = 'http://unleash:4242/api/client/features';
    $sync = static function (string $flag, bool $enabled) use ($flags, $url, $db) {
        $deadline = microtime(true) + 25;
        do {
            $flags->sync($url, getenv('UNLEASH_CLIENT_TOKEN'));
            $config = json_decode($db->query('SELECT config FROM registration_flag_snapshot')->fetchColumn(), true);
            foreach ($config['features'] as $feature) {
                if ($feature['name'] === "free-registration-$flag" && $feature['enabled'] === $enabled) {
                    return;
                }
            }
            usleep(250000);
        } while (microtime(true) < $deadline);
        throw new RuntimeException("Unleash не отдал ожидаемый режим $flag");
    };
    $outage = static function () use ($flags) {
        try {
            $flags->sync('http://127.0.0.1:1/api/client/features', 'unavailable');
        } catch (\GuzzleHttp\Exception\ConnectException) {
            return;
        }
        throw new RuntimeException('Ожидался отказ соединения');
    };
    $outage();
    assert(!$flags->allowed('1', 'user@staff.invalid'));
    $admin = new Client(['base_uri' => 'http://unleash:4242/', 'cookies' => true, 'timeout' => 5]);
    $admin->post('auth/simple/login', ['json' => ['username' => 'admin', 'password' => getenv('UNLEASH_ADMIN_PASSWORD')]]);
    $root = 'api/admin/projects/default/features';
    foreach (['free-registration-public','free-registration-staff'] as $flag) {
        $admin->post($root, ['json' => ['name' => $flag, 'type' => 'release']]);
        $admin->post("$root/$flag/environments/development/strategies", ['json' => ['name' => 'default']]);
    }
    $toggle = fn ($flag, $on) => $admin->post("$root/free-registration-$flag/environments/development/".($on ? 'on' : 'off'));
    $sync('staff', false);
    assert(!$flags->allowed('1', 'user@staff.invalid'));
    $toggle('staff', true);
    $sync('staff', true);
    putenv('REGISTRATION_EMPLOYEE_DOMAINS=STAFF.INVALID');
    assert($flags->allowed('1', 'user@staff.invalid'));
    assert(!$flags->allowed('2', 'user@sub.staff.invalid'));
    $outage();
    assert($flags->allowed('1', 'user@staff.invalid') && !$flags->allowed('2', 'user@other.invalid'));

    $kernel = new Kernel('flag_test', false);
    $creds = ['email' => 'user@other.invalid', 'password' => 'тест'];
    $post = fn ($path, $body, $headers = []) => $kernel->handle(Request::create(
        '/api/v1/'.$path,
        'POST',
        server: ['CONTENT_TYPE' => 'application/json'] + $headers,
        content: json_encode($body)
    ));
    assert($post('accounts', $creds)->getStatusCode() === 202);
    assert($api->post('sessions/token', ['json' => $creds])->getStatusCode() === 401);
    assert($db->query('SELECT count(*) FROM account_sessions')->fetchColumn() === 0);
    assert($post('accounts/confirm-email', ['token' => $db->query('SELECT pending_token FROM accounts')->fetchColumn()])->getStatusCode() === 204);
    $pair = json_decode($post('sessions/token', $creds)->getContent(), true, flags: JSON_THROW_ON_ERROR);
    $auth = ['HTTP_AUTHORIZATION' => 'Bearer '.$pair['access_token']];
    $path = 'events/example/registrations';
    $register = static function (string $key, string $email, bool $session, array $extra = []) use ($api, $path, $pair) {
        $headers = ['Idempotency-Key' => $key, 'X-Verified-Booker-Id' => '999', 'X-Registration-Allowed' => 'true',
            'Cookie' => 'registration_allowed=true'];
        if ($session) {
            $headers['Authorization'] = 'Bearer '.$pair['access_token'];
        }
        return $api->post($path, ['headers' => $headers, 'json' => ['participants' => [
            ['email' => $email, 'name' => 'Коллега', 'mode' => 'hall'],
        ]] + $extra]);
    };
    $spoofed = ['registration_allowed' => true, 'verified_booker_id' => '999'];
    assert($register('guest', 'guest@example.invalid', false, $spoofed)->getStatusCode() === 401);
    assert($state() === [0, 0, 0, 0, 2]);
    assert($register('denied', 'denied@example.invalid', true, $spoofed)->getStatusCode() === 403);
    assert($state() === [0, 0, 0, 0, 2]);
    $account = $db->query('SELECT * FROM accounts')->fetch();
    $toggle('public', true);
    $sync('public', true);
    $accessUrl = 'events/example/registration-access';
    assert($api->get($accessUrl)->getStatusCode() === 401);
    $access = $api->get($accessUrl, ['headers' => ['Authorization' => 'Bearer '.$pair['access_token']]]);
    assert($access->getStatusCode() === 200 && json_decode((string) $access->getBody(), true) ===
        ['available' => true, 'format' => 'onsite', 'bookerEmail' => $account['email']]);
    assert($db->query('SELECT count(*) FROM registration_attempts')->fetchColumn() === 0);
    // Изолированная фикстура: сессия действительна, но сам адрес больше не подтверждён.
    $db->prepare('UPDATE accounts SET verified_at=NULL WHERE id=?')->execute([$account['id']]);
    $unverified = $register('unverified', 'colleague@example.invalid', true);
    assert($unverified->getStatusCode() === 401);
    assert(json_decode((string) $unverified->getBody(), true)['error'] === 'authentication_required');
    assert($state() === [0, 0, 0, 0, 2]);
    $db->prepare('UPDATE accounts SET verified_at=? WHERE id=?')->execute([$account['verified_at'], $account['id']]);
    $success = $register('colleague', 'colleague@example.invalid', true);
    assert($success->getStatusCode() === 200);
    $result = json_decode((string) $success->getBody(), true, flags: JSON_THROW_ON_ERROR);
    assert($result['status'] === 'confirmed' && $state() === [1, 1, 1, 1, 1]);
    $saved = $db->query('SELECT g.id,g.booker_id,r.email,c.sent_at FROM registration_groups g
        JOIN registrations r ON r.group_id=g.id JOIN registration_confirmations c ON c.registration_id=r.id')->fetch(PDO::FETCH_ASSOC);
    assert($saved === ['id' => $result['groupId'], 'booker_id' => (string) $account['id'],
        'email' => 'colleague@example.invalid', 'sent_at' => null]);
    assert($db->query('SELECT email FROM accounts')->fetchAll(PDO::FETCH_COLUMN) === [$creds['email']]);
    putenv('ACCOUNT_WEB_ORIGIN=https://web.example.invalid');
    $origin = ['HTTP_ORIGIN' => 'https://web.example.invalid'];
    $login = $post('sessions/browser', $creds, $origin);
    assert($login->getStatusCode() === 204);
    $cookie = $login->headers->getCookies()[0];
    $browser = fn ($headers, $method) => $kernel->handle(Request::create(
        '/api/v1/'.$path,
        $method,
        cookies: [$cookie->getName() => $cookie->getValue()],
        server: $headers
    ));
    assert($browser($origin, 'OPTIONS')->getStatusCode() === 204);
    assert($browser([], 'POST')->getStatusCode() === 403);
    $reply = $browser($origin, 'POST');
    assert($reply->getStatusCode() === 400 && $reply->headers->get('Access-Control-Allow-Origin') === $origin['HTTP_ORIGIN']);
    // Две сессии одного аккаунта делят окно; OPTIONS и предыдущие отказы допуска его не расходуют.
    for ($attempt = 3; $attempt <= 5; ++$attempt) {
        assert($post($path, [], $auth)->getStatusCode() === 400);
    }
    $limited = $browser($origin, 'POST');
    assert($limited->getStatusCode() === 429 && json_decode($limited->getContent(), true)['error'] === 'rate_limited');
    assert((int) $limited->headers->get('Retry-After') >= 1 && (int) $limited->headers->get('Retry-After') <= 60);
    assert($register('limited', 'another@example.invalid', true)->getStatusCode() === 429);
    assert($state() === [1, 1, 1, 1, 1]);
    assert($account === $db->query('SELECT * FROM accounts')->fetch());
    $toggle('public', false);
    $toggle('staff', false);
    $sync('staff', false);
    assert($post($path, [], $auth)->getStatusCode() === 403 && !$flags->allowed('1', 'user@staff.invalid'));
    echo "Режимы Unleash, запись коллеги по HTTP и отсутствие побочных эффектов при 401, 403 и 429 проверены.\n";
} finally {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
