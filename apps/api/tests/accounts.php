<?php

use App\Account\VerificationDelivery;
use App\Kernel;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$kernel = new Kernel('test', false);
$post = fn ($path, $data) => $kernel->handle(Request::create(
    '/api/v1/accounts'.$path,
    'POST',
    server: ['CONTENT_TYPE' => 'application/json'],
    content: json_encode($data, JSON_THROW_ON_ERROR)
));
$child = fn (...$args) => proc_open([PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, ...$args], [], $pipes);
if (($argv[1] ?? '') === 'confirm') {
    $response = $post('/confirm-email', ['token' => $argv[2]]);
    assert(!$response->headers->has('Set-Cookie'));
    exit(match ($response->getStatusCode()) {
        204 => 0, 400 => 1, default => 2
    });
}
if (($argv[1] ?? '') === 'send') {
    assert((new VerificationDelivery($db, 'smtp://'.$argv[2], 'https://web.example.invalid', new \App\Account\AccountConfig()))->deliverNext());
    exit;
}

$schema = 'account_test_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    $db->exec(file_get_contents(__DIR__.'/../migrations/007_accounts.sql'));
    $db->exec(file_get_contents(__DIR__.'/../migrations/008_sessions.sql'));
    $db->exec(file_get_contents(__DIR__.'/../migrations/027_account_recovery.sql'));
    $db->exec(file_get_contents(__DIR__.'/../migrations/028_verification_context.sql'));
    $body = ['email' => ' User+alias@EXAMPLE.INVALID ', 'password' => 'первый пароль'];
    assert($post('', $body)->getStatusCode() === 202);
    $body['password'] = 'другой пароль';
    assert($post('', $body)->getStatusCode() === 202);
    $row = $db->query('SELECT * FROM accounts')->fetchAll(PDO::FETCH_ASSOC);
    assert(count($row) === 1 && $row[0]['email'] === 'User+alias@example.invalid');
    assert($row[0]['verified_at'] === null && password_verify('первый пароль', $row[0]['password_hash']));
    assert($post('/confirm-email', ['token' => str_repeat('0', 64)])->getStatusCode() === 400);
    $old = $row[0]['pending_token'];
    $db->exec("UPDATE accounts SET expires_at=now()");
    assert($post('/confirm-email', ['token' => $old])->getStatusCode() === 400);
    $body += ['lang' => 'en','returnTo' => '/events/print-studio#program'];
    assert($post('', $body)->getStatusCode() === 202);
    $server = stream_socket_server('tcp://127.0.0.1:0');
    $worker = $child('send', stream_socket_get_name($server, false));
    $client = stream_socket_accept($server, 5);
    assert($client !== false);
    stream_set_timeout($client, 5);
    fwrite($client, "220 test ready\r\n");
    $message = '';
    while (($line = fgets($client)) !== false) {
        if (str_starts_with($line, 'RCPT TO:')) {
            assert(str_contains($line, '<User+alias@example.invalid>'));
        }
        if (trim($line) === 'DATA') {
            fwrite($client, "354 send data\r\n");
            while (($line = fgets($client)) !== false && $line !== ".\r\n") {
                $message .= $line;
            }
        }
        fwrite($client, "250 OK\r\n");
        if ($message !== '') {
            break;
        }
    }
    fclose($client);
    fclose($server);
    assert(proc_close($worker) === 0);
    $text = base64_decode(explode("\r\n\r\n", $message, 2)[1], true);
    assert(preg_match('~https://web\.example\.invalid/confirm-email\?lang=en&returnTo=%2Fevents%2Fprint-studio%23program#([0-9a-f]{64})~', $text, $match) === 1);
    assert($match[1] !== $old && $db->query('SELECT pending_token FROM accounts')->fetchColumn() === null);
    putenv('ACCOUNT_WEB_ORIGIN=https://web.example.invalid');
    foreach (['' => '', '?lang=en&returnTo=%2Fevents%2Fprint-studio%23program' => '?lang=en&returnTo=%2Fevents%2Fprint-studio%23program',
        '?lang=ru&returnTo=https://outside.invalid/&token=ignored' => '?lang=ru&returnTo=%2F'] as $query => $expected) {
        $legacy = $kernel->handle(Request::create('https://api.example.invalid/confirm-email'.$query));
        assert($legacy->getStatusCode() === 302 && $legacy->getContent() === '');
        assert($legacy->headers->get('Location') === 'https://web.example.invalid/confirm-email'.$expected);
        assert($legacy->headers->get('Referrer-Policy') === 'no-referrer');
    }
    assert($kernel->handle(Request::create('https://web.example.invalid/confirm-email'))->getStatusCode() === 503);
    assert($kernel->handle(Request::create('/api/v1/accounts/confirm-email'))->getStatusCode() === 405);
    assert($db->query('SELECT verified_at IS NULL FROM accounts')->fetchColumn());

    // Оба процесса должны дойти до UPDATE до снятия блокировки.
    $db->beginTransaction();
    $db->query('SELECT id FROM accounts FOR UPDATE')->fetchColumn();
    putenv("PGAPPNAME=$schema");
    $workers = [$child('confirm', $match[1]), $child('confirm', $match[1])];
    $until = microtime(true) + 8;
    do {
        $db->query('SELECT pg_stat_clear_snapshot()');
        $waiting = $db->query("SELECT count(*) FROM pg_stat_activity WHERE application_name='$schema' AND wait_event_type='Lock'")->fetchColumn();
        if ($waiting == 2) {
            break;
        }
        usleep(20000);
    } while (microtime(true) < $until);
    $db->commit();
    $results = array_map('proc_close', $workers);
    sort($results);
    assert($waiting == 2 && $results === [0, 1]);
    assert($post('/confirm-email', ['token' => $match[1]])->getStatusCode() === 400);
    assert($db->query('SELECT count(*) FROM accounts WHERE verified_at IS NOT NULL AND token_hash IS NULL')->fetchColumn() == 1);
    putenv('ACCOUNT_RECOVERY_WEB_ORIGIN=https://web.example.invalid');
    $uuid = '726f4ea3-2422-4578-812c-cb5ea29ddd59';
    foreach (["/me/events/lesson?lang=en&from=mail#withdraw=$uuid", "/me/events/lesson#cancel=$uuid",
        '/events/lesson#program', '/me/events/lesson#cancel=bad', "//other.invalid", "/events/lesson#withdraw=$uuid"] as $i => $target) {
        $email = "case$i@example.invalid";
        assert($post('', ['email' => $email,'password' => 'тест','returnTo' => $target])->getStatusCode() === 202);
        $saved = $db->prepare('SELECT verification_return_path FROM accounts WHERE email=?');
        $saved->execute([$email]);
        assert($saved->fetchColumn() === ($i < 3 ? $target : '/'));
    }
    $db->exec("DELETE FROM accounts WHERE email LIKE 'case%@example.invalid'");
    foreach (['nobody@example.invalid',$body['email']] as $email) {
        assert($post('/recovery/request', ['email' => $email,'lang' => 'en','returnTo' => '//other.invalid'])->getStatusCode() === 202);
    }
    $jobs = $db->query('SELECT pending_token,return_path FROM account_recovery')->fetchAll(PDO::FETCH_ASSOC);
    assert(count($jobs) === 1 && $jobs[0]['return_path'] === '/');
    assert($post('', ['email' => 'later@example.invalid','password' => 'тест'])->getStatusCode() === 202);
    $db->exec("UPDATE account_recovery SET available_at=now()-interval '1 minute'");
    $delivery = new VerificationDelivery($db, 'smtp://127.0.0.1:1', 'https://web.example.invalid', new \App\Account\AccountConfig());
    assert($delivery->deliverNext());
    assert($db->query('SELECT count(*) FROM account_recovery WHERE available_at>now() AND pending_token IS NOT NULL')->fetchColumn() == 1);
    assert($db->query("SELECT count(*) FROM accounts WHERE email='later@example.invalid' AND available_at<=now()")->fetchColumn() == 1);
    $db->exec("DELETE FROM accounts WHERE email='later@example.invalid'");
    $login = fn ($password) => $kernel->handle(Request::create(
        '/api/v1/sessions/token',
        'POST',
        server:['CONTENT_TYPE' => 'application/json'],
        content:json_encode(['email' => $body['email'],'password' => $password])
    ));
    assert($login('первый пароль')->getStatusCode() === 200);
    $reset = ['token' => $jobs[0]['pending_token'],'password' => 'новый пароль'];
    assert($post('/confirm-email', $reset)->getStatusCode() === 400);
    assert($post('/recovery/reset', $reset)->getStatusCode() === 204);
    assert($post('/recovery/reset', $reset)->getStatusCode() === 400);
    foreach (['первый пароль' => 401,'новый пароль' => 200] as $password => $status) {
        assert($login($password)->getStatusCode() === $status);
        assert($db->query('SELECT count(*) FROM account_sessions')->fetchColumn() == ($status === 200 ? 1 : 0));
    }
    if (($argv[1] ?? '') === 'doubles') {
        $recipient = "$schema@example.invalid";
        assert($post('', ['email' => $recipient, 'password' => 'тестовый пароль'])->getStatusCode() === 202);
        $attempt = fn ($smtp) => (new VerificationDelivery($db, $smtp, 'https://web.example.invalid', new \App\Account\AccountConfig()))->deliverNext();
        assert($attempt('smtp://127.0.0.1:1'));
        assert($db->query('SELECT count(*) FROM accounts WHERE pending_token IS NOT NULL AND available_at > now()')->fetchColumn() == 1);
        $db->exec('UPDATE accounts SET available_at=now() WHERE pending_token IS NOT NULL');
        assert($attempt('smtp://smtp:1025'));
        $mailpit = 'http://mailpit:8025/api/v1';
        $get = static function ($url) {
            $http = curl_init($url);
            curl_setopt_array($http, [CURLOPT_TIMEOUT => 5, CURLOPT_RETURNTRANSFER => true, CURLOPT_FAILONERROR => true]);
            return json_decode(curl_exec($http), true, flags: JSON_THROW_ON_ERROR);
        };
        $messages = $get("$mailpit/search?".http_build_query(['query' => 'to:'.$recipient]))['messages'];
        assert(count($messages) === 1);
        $message = $get("$mailpit/message/".$messages[0]['ID']);
        assert(array_column($message['To'], 'Address') === [$recipient] && $message['Subject'] === 'Подтвердите email');
        assert(preg_match('~https://web\.example\.invalid/confirm-email#([0-9a-f]{64})~', $message['Text'], $match) === 1);
        assert($post('/confirm-email', ['token' => $match[1]])->getStatusCode() === 204);
        echo "Mailpit: после отказа SMTP получено письмо с действительной ссылкой.\n";
    }
    echo "Аккаунт, SMTP-письмо, срок ссылки, повтор и два параллельных запроса проверены.\n";
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
