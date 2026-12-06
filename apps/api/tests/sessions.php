<?php

use App\Kernel;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'sessions_test_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    putenv('ACCOUNT_WEB_ORIGIN=https://web.example.invalid');
    $kernel = new Kernel('test', false);
    $call = static function ($path, $method = 'POST', $body = [], $cookies = [], $headers = []) use ($kernel) {
        return $kernel->handle(Request::create(
            '/api/v1/'.$path,
            $method,
            cookies: $cookies,
            server: $headers + ['CONTENT_TYPE' => 'application/json', 'HTTPS' => 'on'],
            content: json_encode($body)
        ));
    };
    foreach (['007_accounts','008_sessions','028_verification_context'] as $migration) {
        $db->exec(file_get_contents(__DIR__."/../migrations/$migration.sql"));
    }
    $credentials = ['email' => ' User@EXAMPLE.INVALID ', 'password' => 'тестовый пароль'];
    assert($call('accounts', body: $credentials)->getStatusCode() === 202);
    assert($call('sessions/token', body: $credentials)->getStatusCode() === 401);
    assert($call('accounts/confirm-email', body: ['token' => $db->query('SELECT pending_token FROM accounts')->fetchColumn()])->getStatusCode() === 204);
    assert($call('sessions/token', body: ['password' => 'неверный'] + $credentials)->getStatusCode() === 401);
    $origin = ['HTTP_ORIGIN' => 'https://web.example.invalid'];
    $browser = 'sessions/browser';
    foreach ([$browser, "$browser/refresh"] as $path) {
        $options = $call($path, 'OPTIONS', headers: $origin);
        assert($options->getStatusCode() === 204 && $options->headers->get('Access-Control-Allow-Origin') === $origin['HTTP_ORIGIN']);
    }
    foreach ([[], ['HTTP_ORIGIN' => 'https://other.example.invalid']] as $bad) {
        assert($call($browser, body: $credentials, headers: $bad)->getStatusCode() === 403);
    }
    $response = $call($browser, body: $credentials, headers: $origin);
    assert($response->getStatusCode() === 204 && $response->getContent() === '');
    $cookie = $response->headers->getCookies()[0];
    assert($cookie->getName() === '__Host-eventhub' && $cookie->isSecure() && $cookie->isHttpOnly()
        && $cookie->getSameSite() === 'lax' && $cookie->getDomain() === null && $cookie->getPath() === '/');
    $jar = [$cookie->getName() => $cookie->getValue()];
    // Оба срока выданы одним INSERT: отсчитываем сутки от момента выдачи, а не от часов PHP.
    $issued = $db->prepare("SELECT (expires_at = access_until - interval '15 minutes' + interval '24 hours')::int
        FROM account_sessions WHERE refresh_hash=?");
    $issued->execute([hash('sha256', $cookie->getValue())]);
    assert($issued->fetchColumn() === 1);
    assert($call("$browser/refresh", cookies: $jar)->getStatusCode() === 403);
    assert($call($browser, 'DELETE', cookies: $jar)->getStatusCode() === 403);
    $renewed = $call("$browser/refresh", cookies: $jar, headers: $origin)->headers->getCookies()[0];
    assert($cookie->getValue() !== $renewed->getValue() && $cookie->getExpiresTime() === $renewed->getExpiresTime());
    $jar[$cookie->getName()] = $renewed->getValue();
    $logout = $call($browser, 'DELETE', cookies: $jar, headers: $origin);
    assert($logout->getStatusCode() === 204 && $logout->headers->getCookies()[0]->isCleared());
    assert($call("$browser/refresh", cookies: $jar, headers: $origin)->getStatusCode() === 401);

    $separate = $call($browser, body: $credentials, headers: $origin)->headers->getCookies()[0];
    $before = $call($browser, body: $credentials, headers: $origin)->headers->getCookies()[0];
    $beforeJar = [$before->getName() => $before->getValue()];
    $after = $call("$browser/refresh", cookies: $beforeJar, headers: $origin)->headers->getCookies()[0];
    assert($call($browser, 'DELETE', cookies: $beforeJar, headers: $origin)->getStatusCode() === 204);
    $issued->execute([hash('sha256', $after->getValue())]);
    assert($issued->fetchColumn() === false);
    assert($call("$browser/refresh", cookies: [$separate->getName() => $separate->getValue()], headers: $origin)->getStatusCode() === 204);

    $cookie = $call($browser, body: $credentials, headers: $origin)->headers->getCookies()[0];
    $deadline = $db->prepare("UPDATE account_sessions SET expires_at=clock_timestamp() + CAST(? AS interval)
        WHERE client='browser' AND refresh_hash=? RETURNING extract(epoch FROM expires_at)::bigint");
    $deadline->execute(['30 seconds', hash('sha256', $cookie->getValue())]);
    $absoluteExpiry = (int)$deadline->fetchColumn();
    $response = $call("$browser/refresh", cookies: [$cookie->getName() => $cookie->getValue()], headers: $origin);
    assert($response->getStatusCode() === 204);
    $cookie = $response->headers->getCookies()[0];
    assert($cookie->getExpiresTime() === $absoluteExpiry);
    $deadline->execute(['0 seconds', hash('sha256', $cookie->getValue())]);
    assert($deadline->fetchColumn() !== false);
    assert($call("$browser/refresh", cookies: [$cookie->getName() => $cookie->getValue()], headers: $origin)->getStatusCode() === 401);

    $path = 'sessions/token';
    $login = fn () => json_decode($call($path, body: $credentials)->getContent(), true);
    $refresh = fn ($pair) => $call("$path/refresh", body: ['refresh_token' => $pair['refresh_token']]);
    $exit = fn ($pair) => $call($path, 'DELETE', headers: ['HTTP_AUTHORIZATION' => 'Bearer '.$pair['access_token']]);
    $first = $login();
    assert($first['expires_in'] === 900);
    $issued->execute([hash('sha256', $first['refresh_token'])]);
    assert($issued->fetchColumn() === 1);
    $db->exec("UPDATE account_sessions SET access_until=now()");
    assert($exit($first)->getStatusCode() === 401);
    $second = json_decode($refresh($first)->getContent(), true);
    assert($first['access_token'] !== $second['access_token'] && $first['refresh_token'] !== $second['refresh_token']);
    assert($refresh($first)->getStatusCode() === 401 && $refresh($second)->getStatusCode() === 401);
    assert($exit($second)->getStatusCode() === 401);
    $active = $login();
    assert($exit($active)->getStatusCode() === 204 && $refresh($active)->getStatusCode() === 401);
    $pair = $login();
    $db->exec("UPDATE account_sessions SET expires_at=now()+interval '30 seconds'");
    $pair = json_decode($refresh($pair)->getContent(), true);
    assert($pair['expires_in'] > 0 && $pair['expires_in'] <= 30);
    $db->exec('UPDATE account_sessions SET expires_at=clock_timestamp()');
    assert($refresh($pair)->getStatusCode() === 401 && $exit($pair)->getStatusCode() === 401);
    foreach ([
        ['local', '1', 'http://localhost:3181', 204],
        ['local', '1', 'http://127.0.0.1:3181', 204],
        ['local', '1', 'http://127.0.0.2:3181', 403],
        ['prod', '1', 'http://127.0.0.1:3181', 403],
        ['local', '0', 'http://localhost:3181', 403],
        ['prod', '1', 'http://localhost:3181', 403],
        ['local', '1', 'http://localhost.example:3181', 403],
        ['prod', '0', 'https://web.example.invalid', 204],
    ] as [$env, $flag, $address, $expected]) {
        putenv("APP_ENV=$env");
        putenv("ACCOUNT_LOCALHOST_LOGIN=$flag");
        putenv("ACCOUNT_WEB_ORIGIN=$address");
        assert($call($browser, 'OPTIONS', headers: ['HTTP_ORIGIN' => $address])->getStatusCode() === $expected);
        assert($call($browser, 'OPTIONS', headers: ['HTTP_ORIGIN' => 'http://localhost:3999'])->getStatusCode() === 403);
        if ($address === 'http://127.0.0.1:3181') {
            assert($call($browser, 'OPTIONS', headers: ['HTTP_ORIGIN' => 'http://localhost:3181'])->getStatusCode() === 403);
        }
    }
    putenv('ACCOUNT_WEB_ORIGIN=http://localhost:3181');
    putenv('ACCOUNT_LOCALHOST_LOGIN=1');
    foreach ([['local','0',403],['local','1',204],['prod','1',403]] as [$mode,$aliases,$status]) {
        putenv("APP_ENV=$mode");
        putenv("EVENTHUB_DEV_ALIASES=$aliases");
        assert($call($browser, 'OPTIONS', headers: ['HTTP_ORIGIN' => 'http://127.0.0.1:3181'])->getStatusCode() === $status);
        assert($call($browser, 'OPTIONS', headers: ['HTTP_ORIGIN' => 'http://127.0.0.1:3182'])->getStatusCode() === 403);
    }
    echo "Оба клиента: вход, срок, обновление, отзыв и защита Origin проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
