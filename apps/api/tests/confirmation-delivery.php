<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Kernel;
use App\Registration\ConfirmationDelivery;
use App\Registration\FreeRegistration;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
putenv('ACCOUNT_API_ORIGIN=https://api.example.invalid');
if (($argv[1] ?? '') === 'worker') {
    assert((new ConfirmationDelivery($db, 'smtp://'.$argv[2], new \App\Account\AccountOrigin(new \App\Account\AccountConfig()), new \App\Registration\RegistrationMail()))->deliverNext());
    exit;
}
$schema = 'mail_test_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $batch = EventBatch::parse(file_get_contents(getenv('TEST_EVENT_FIXTURE') ?: 'http://export:8090/events'));
    $id = 'print-studio';
    $url = 'https://stream.example.invalid/confirmation-test';
    $batch[$id] = array_replace($batch[$id], ['price' => '0', 'format' => 'online', 'streamUrl' => $url,
        'registrationOpensAt' => '2000-01-01T00:00:00+03:00', 'startsAt' => '2100-01-01T00:00:00+03:00']);
    $projection->import($batch);
    $register = new FreeRegistration($db);
    $people = array_map(fn ($i) => ['name' => "Коллега $i", 'email' => "$schema-$i@example.invalid", 'mode' => 'online'], [1, 2]);
    $booker = (string) $db->query("INSERT INTO accounts(email,password_hash,verified_at)
        VALUES ('booker@example.invalid','unused',now()) RETURNING id")->fetchColumn();
    $access = bin2hex(random_bytes(32));
    $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,refresh_hash,access_until)
        VALUES (?,'token',?,?,now()+interval '15 minutes')")->execute([$booker, hash('sha256', $access), hash('sha256', random_bytes(32))]);
    $group = $register->register($id, $booker, 'mail', $people);
    assert($register->register($id, $booker, 'mail', $people) === $group);
    if (($argv[1] ?? '') === 'doubles') {
        require __DIR__.'/mailpit-check.php';
        checkMailpit($db, $schema, $people, $url, $batch[$id]['title']);
        return;
    }

    // Только локальная проверка транспорта. Не заменяет приёмку с выданными Mailpit и Toxiproxy.
    $server = stream_socket_server('tcp://127.0.0.1:0');
    $address = stream_socket_get_name($server, false);
    // Процесс уже получил задание, но ещё не получил даже приветствия SMTP.
    $interrupted = proc_open([PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, 'worker', $address], [], $pipes);
    $connection = stream_socket_accept($server, 5);
    assert($connection !== false);
    proc_terminate($interrupted, 9);
    proc_close($interrupted);
    fclose($connection);
    assert($db->query('SELECT count(*) FROM registration_stream_grants')->fetchColumn() === 1);
    assert($db->query('SELECT count(*) FROM registration_confirmations WHERE attempts=1 AND sent_at IS NULL AND available_at > now()')->fetchColumn() === 1);
    // В тестовой схеме перемещаем срок захвата в прошлое вместо ожидания минуты.
    $db->exec("UPDATE registration_confirmations SET available_at=now()-interval '1 second' WHERE attempts=1");
    $messages = [];
    $kernel = new Kernel('test', false);
    $links = [];
    $cancelMessages = [];
    $cancelled = null;
    $cancelRecipients = [];
    for ($attempt = 0; $attempt < 5; $attempt++) {
        if ($attempt === 2) {
            $projection->import([['id' => $id, 'published' => false, 'publicationOnly' => true]]);
            $withdrawn = $db->prepare('SELECT stream_url FROM events WHERE id=? AND withdrawn AND NOT published');
            $withdrawn->execute([$id]);
            assert($withdrawn->fetchColumn() === $url);
        }
        $worker = proc_open([PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, 'worker', $address], [], $pipes);
        $client = stream_socket_accept($server, 5);
        assert($client !== false);
        stream_set_timeout($client, 8);
        fwrite($client, "220 test ready\r\n");
        $message = '';
        $recipient = null;
        while (($line = fgets($client)) !== false) {
            if (str_starts_with($line, 'RCPT TO:')) {
                $recipient = trim(substr($line, 8), " <>\r\n");
            }
            if (trim($line) === 'DATA') {
                fwrite($client, "354 send data\r\n");
                while (($line = fgets($client)) !== false && $line !== ".\r\n") {
                    $message .= $line;
                }
                assert($line === ".\r\n");
                if ($attempt === 1) {
                    assert($db->query('SELECT count(*) FROM registrations')->fetchColumn() === 2);
                    sleep(20);
                }
                if ($attempt === 2) {
                    assert(is_string($recipient));
                    $cancelled = $recipient;
                    $cancelRecipients = [$cancelled, 'booker@example.invalid'];
                    $find = $db->prepare('SELECT id FROM registrations WHERE email=?');
                    $find->execute([$cancelled]);
                    $cancel = Request::create(
                        "/api/v1/me/events/$id/registrations/".$find->fetchColumn(),
                        'DELETE',
                        server: ['HTTP_AUTHORIZATION' => 'Bearer '.$access]
                    );
                    assert($kernel->handle($cancel)->getStatusCode() === 204);
                }
                if ($attempt === 0) {
                    // Данные приняты, соединение оборвалось до ответа SMTP.
                    break;
                }
                fwrite($client, "250 accepted\r\n");
            } elseif (trim($line) === 'QUIT') {
                fwrite($client, "221 bye\r\n");
                break;
            } else {
                fwrite($client, "250 ok\r\n");
            }
        }
        fclose($client);
        assert(proc_close($worker) === 0);
        assert(str_contains($message, "To: <$recipient>\r\n"));
        [$headers, $body] = explode("\r\n\r\n", $message, 2);
        $body = base64_decode($body, true);
        assert(preg_match('/^Message-ID: (.+)\r$/m', $headers, $match) === 1);
        if ($attempt >= 3) {
            assert(in_array($recipient, $cancelRecipients, true) && !isset($cancelMessages[$recipient]));
            assert(str_contains($headers, base64_encode('Запись отменена')));
            assert(str_contains($body, $cancelled) && str_contains($body, $batch[$id]['title']));
            assert(!str_contains($body, $url) && !str_contains($body, '/registration-stream'));
            $cancelMessages[$recipient] = $match[1];
            continue;
        }
        assert(in_array($recipient, array_column($people, 'email'), true));
        assert(!str_contains($body, $url) && str_contains($body, $batch[$id]['title']));
        assert(preg_match('~https://api\.example\.invalid(/api/v1/registration-stream)#([a-f0-9]{64})$~D', $body, $link) === 1);
        if (isset($links[$recipient])) {
            assert($links[$recipient] === $link);
        }
        $links[$recipient] = $link;
        foreach ($people as $person) {
            if ($person['email'] !== $recipient) {
                assert(!str_contains($headers.$body, $person['email']));
            }
        }
        if (isset($messages[$recipient])) {
            assert($messages[$recipient] === $match[1]);
        }
        $messages[$recipient] = $match[1];
        if ($attempt === 0) {
            assert($db->query('SELECT count(*) FROM registration_confirmations WHERE sent_at IS NULL AND last_error IS NOT NULL AND available_at > now()')->fetchColumn() === 1);
        }
    }
    assert(count(array_unique($messages)) === 2);
    assert($db->query('SELECT count(*) FROM registration_stream_grants')->fetchColumn() === 2);
    assert($db->query('SELECT count(pending_stream_token) FROM registration_confirmations')->fetchColumn() === 0);
    assert(is_string($cancelled));
    assert(count(array_unique([...array_values($messages), ...array_values($cancelMessages)])) === 4);
    assert($db->query('SELECT count(*) FROM registration_confirmations WHERE sent_at IS NOT NULL AND last_error IS NULL')->fetchColumn() === 3);
    foreach ($links as $recipient => [, $path, $token]) {
        $scan = $kernel->handle(Request::create($path));
        assert($scan->getStatusCode() === 200 && !$scan->headers->has('Location') && !str_contains($scan->getContent(), $url));
        $open = $kernel->handle(Request::create($path, 'POST', ['token' => $token]));
        assert($open->getStatusCode() === ($recipient === $cancelled ? 404 : 303));
        assert($open->headers->get('Location') === ($recipient === $cancelled ? null : $url));
        assert(!str_contains($open->getContent(), $url));
    }
    assert(!(new ConfirmationDelivery($db, 'smtp://'.$address, new \App\Account\AccountOrigin(new \App\Account\AccountConfig()), new \App\Registration\RegistrationMail()))->deliverNext());
    fclose($server);
    echo "Два адресата, подтверждение, задержка 20 секунд и повтор после ошибки SMTP проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
