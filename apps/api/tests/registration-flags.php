<?php

// Только отдельный пустой стенд: тест создаёт флаги в проекте default.
use App\Kernel;
use App\Registration\RegistrationFlags;
use GuzzleHttp\Client;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) throw new RuntimeException('Нужен -d zend.assertions=1');
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'flags_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    putenv("PGOPTIONS=-c search_path=$schema");
    $db->exec("SET search_path TO $schema");
    foreach (['007_accounts','008_sessions','009_registration_flags','010_registration_attempts'] as $name) $db->exec(file_get_contents("migrations/$name.sql"));
    $flags = new RegistrationFlags($db);
    $url = 'http://unleash:4242/api/client/features';
    $sync = static function (string $flag, bool $enabled) use ($flags, $url, $db) {
        $deadline = microtime(true) + 25;
        do {
            $flags->sync($url, getenv('UNLEASH_CLIENT_TOKEN'));
            $config = json_decode($db->query('SELECT config FROM registration_flag_snapshot')->fetchColumn(), true);
            foreach ($config['features'] as $feature) {
                if ($feature['name'] === "free-registration-$flag" && $feature['enabled'] === $enabled) return;
            }
            usleep(250000);
        } while (microtime(true) < $deadline);
        throw new RuntimeException("Unleash не отдал ожидаемый режим $flag");
    };
    $outage = static function () use ($flags) {
        try {
            $flags->sync('http://127.0.0.1:1/api/client/features', 'unavailable');
        } catch (\GuzzleHttp\Exception\ConnectException) { return; }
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
    $post = fn ($path, $body, $headers = []) => $kernel->handle(Request::create('/api/v1/'.$path, 'POST',
        server: ['CONTENT_TYPE' => 'application/json'] + $headers, content: json_encode($body)));
    assert($post('accounts', $creds)->getStatusCode() === 202);
    assert($post('accounts/confirm-email', ['token' => $db->query('SELECT pending_token FROM accounts')->fetchColumn()])->getStatusCode() === 204);
    $pair = json_decode($post('sessions/token', $creds)->getContent(), true, flags: JSON_THROW_ON_ERROR);
    $auth = ['HTTP_AUTHORIZATION' => 'Bearer '.$pair['access_token']];
    $path = 'events/example/registrations';
    assert($post($path, ['registration_allowed' => true])->getStatusCode() === 401);
    assert($post($path, [], $auth)->getStatusCode() === 403);
    $account = $db->query('SELECT * FROM accounts')->fetch();
    $toggle('public', true);
    $sync('public', true);
    // Без ключа команды допущенный запрос доходит до обычной валидации, но не создаёт запись.
    assert($post($path, [], $auth)->getStatusCode() === 400);
    putenv('ACCOUNT_WEB_ORIGIN=https://web.example.invalid');
    $origin = ['HTTP_ORIGIN' => 'https://web.example.invalid'];
    $login = $post('sessions/browser', $creds, $origin);
    assert($login->getStatusCode() === 204);
    $cookie = $login->headers->getCookies()[0];
    $browser = fn ($headers, $method) => $kernel->handle(Request::create('/api/v1/'.$path, $method,
        cookies: [$cookie->getName() => $cookie->getValue()], server: $headers));
    assert($browser($origin, 'OPTIONS')->getStatusCode() === 204);
    assert($browser([], 'POST')->getStatusCode() === 403);
    $reply = $browser($origin, 'POST');
    assert($reply->getStatusCode() === 400 && $reply->headers->get('Access-Control-Allow-Origin') === $origin['HTTP_ORIGIN']);
    // Две сессии одного аккаунта делят окно; OPTIONS и предыдущие отказы допуска его не расходуют.
    for ($attempt = 3; $attempt <= 5; ++$attempt) assert($post($path, [], $auth)->getStatusCode() === 400);
    $limited = $browser($origin, 'POST');
    assert($limited->getStatusCode() === 429 && json_decode($limited->getContent(), true)['error'] === 'rate_limited');
    assert((int) $limited->headers->get('Retry-After') >= 1 && (int) $limited->headers->get('Retry-After') <= 60);
    assert($account === $db->query('SELECT * FROM accounts')->fetch());
    $toggle('public', false);
    $toggle('staff', false);
    $sync('staff', false);
    assert($post($path, [], $auth)->getStatusCode() === 403 && !$flags->allowed('1', 'user@staff.invalid'));
    echo "Режимы Unleash, точный домен, сессия, неизменность аккаунта и сбой обновления проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
