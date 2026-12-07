<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\RegistrationController;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
require __DIR__.'/fixtures/app-service.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}

function sendRegistration(?string $booker, string $key, string $email, string $mode = 'hall', ?bool $allowed = true): array
{
    $request = Request::create('/api/v1/events/print-studio/registrations', 'POST', server: [
        'HTTP_IDEMPOTENCY_KEY' => $key, 'CONTENT_TYPE' => 'application/json',
    ], content: json_encode(['participants' => [['email' => $email, 'name' => 'Участник', 'mode' => $mode]]]));
    if ($booker !== null) {
        $request->attributes->set('verified_booker_id', $booker);
    }
    if ($allowed !== null) {
        $request->attributes->set('registration_allowed', $allowed);
    }
    $response = appService(RegistrationController::class)->create($request, 'print-studio');
    return [$response->getStatusCode(), json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR)];
}

if (($argv[1] ?? '') === 'worker') {
    echo json_encode(sendRegistration(...array_slice($argv, 2)));
    exit;
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'reg_api_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema -c statement_timeout=8000");
    putenv("PGAPPNAME=$schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $acceptance = $argv[1] ?? '';
    $batch = EventBatch::parse(file_get_contents($acceptance === 'mail-chaos' ? 'php://stdin' : 'http://export:8090/events'));
    $event = &$batch['print-studio'];
    $event['published'] = true;
    $event['registrationOpensAt'] = '2000-01-01T00:00:00+03:00';
    $event['startsAt'] = '2100-01-01T00:00:00+03:00';
    $event['price'] = '0';
    $event['hallCapacity'] = 1;
    $event['format'] = 'hybrid';
    $projection->import($batch);
    assert(sendRegistration(null, 'key', 'a@example.invalid', allowed: null)[0] === 401);
    // Даже при допуске к функции отсутствие проверенной личности запрещает запись.
    assert(sendRegistration(null, 'unverified', 'a@example.invalid', allowed: true)[0] === 401);
    assert(sendRegistration('a', 'key', 'a@example.invalid', allowed: false)[0] === 403);
    foreach (['registration_groups', 'registrations', 'seat_allocations', 'registration_confirmations'] as $table) {
        assert($db->query("SELECT count(*) FROM $table")->fetchColumn() === 0);
    }
    assert(sendRegistration('a', '', 'a@example.invalid')[0] === 400);
    assert(sendRegistration('a', 'invalid', 'bad-email')[0] === 422);

    $waitProxy = static function (bool $enabled): void {
        $deadline = microtime(true) + 40;
        do {
            $state = json_decode((string) @file_get_contents('http://smtp:8474/proxies/smtp'), true);
            if (($state['enabled'] ?? null) === $enabled && $state['upstream'] === 'mailpit:1025') {
                return;
            }
            usleep(100000);
        } while (microtime(true) < $deadline);
        throw new RuntimeException('Не дождались состояния SMTP-прокси.');
    };
    if ($acceptance === 'mail-chaos') {
        $waitProxy(false);
    }
    foreach (in_array($acceptance, ['mail-ok', 'mail-down', 'mail-chaos'], true) ? ['hall'] : ['hall', 'online', 'quota'] as $race) {
        $mode = $race === 'quota' ? 'online' : $race;
        if ($race === 'quota') {
            $held = array_fill_keys(array_map(fn ($n) => "held$n@example.invalid", range(1, 9)), 'online');
            assert((new \App\Seats\SeatInventory($db))->allocate('print-studio', 'hold', $held, true, 'shared') === 'allocated');
        }
        $db->beginTransaction();
        $db->query("SELECT id FROM events WHERE id='print-studio' FOR UPDATE");
        $workers = [];
        foreach (['a', 'b'] as $worker) {
            $booker = $race === 'quota' ? 'shared' : $worker;
            $email = ($acceptance ? $schema : '').($race === 'online' ? 'same' : $race.$worker).'@example.invalid';
            $key = $race.$worker;
            $p = proc_open(
                [PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, 'worker', $booker, $key, $email, $mode],
                [1 => ['pipe', 'w']],
                $pipes
            );
            $workers[] = [$p, $pipes[1], $email, $booker, $key];
        }
        $deadline = microtime(true) + 5;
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
        $statuses = [];
        foreach ($workers as [$p, $pipe, $email, $booker, $key]) {
            $reply = json_decode(stream_get_contents($pipe), true, flags: JSON_THROW_ON_ERROR);
            fclose($pipe);
            assert(proc_close($p) === 0);
            $statuses[] = $reply[0];
            if ($reply[0] === 409) {
                assert($reply[1]['error'] === match ($race) {
                    'hall' => 'insufficient', 'online' => 'duplicate', 'quota' => 'group_limit',
                });
            }
            $repeat = sendRegistration($booker, $key, $email, $mode);
            assert($repeat === $reply);
            if ($acceptance) {
                echo json_encode(compact('email', 'reply', 'repeat', 'waiting'))."\n";
                if ($reply[0] === 200) {
                    $winner = $email;
                }
            }
        }
        sort($statuses);
        assert($statuses === [200, 409]);
    }
    if ($acceptance) {
        assert(isset($winner));
        $delivery = new \App\Registration\ConfirmationDelivery($db, $acceptance === 'mail-chaos' ? 'smtp://smtp:1025' : 'smtp://mailpit:1025', new \App\Account\AccountOrigin(new \App\Account\AccountConfig()), new \App\Registration\RegistrationMail());
        if ($acceptance === 'mail-chaos') {
            assert($delivery->deliverNext());
            assert($db->query('SELECT count(*) FROM registration_confirmations WHERE attempts=1 AND last_error IS NOT NULL AND sent_at IS NULL')->fetchColumn() === 1);
            $inbox = json_decode(file_get_contents('http://mailpit:8025/api/v1/messages'), true, flags: JSON_THROW_ON_ERROR);
            assert($inbox['total'] === 0);
            echo "Запись подтверждена; первая отправка не удалась, почтовый ящик пуст.\n";
            sleep(16);
            $waitProxy(true);
        }
        if ($acceptance === 'mail-down') {
            // Закрытый порт отдельного Mailpit: настоящий отказ соединения, без изменения рабочего SMTP.
            assert((new \App\Registration\ConfirmationDelivery($db, 'smtp://mailpit:1026', new \App\Account\AccountOrigin(new \App\Account\AccountConfig()), new \App\Registration\RegistrationMail()))->deliverNext());
            $failure = $db->query('SELECT attempts,last_error FROM registration_confirmations WHERE sent_at IS NULL')->fetch();
            assert($failure && $failure['last_error'] !== null && $failure['attempts'] === 1);
            echo json_encode(['smtp_error' => $failure['last_error']])."\n";
            sleep(16);
        }
        assert($delivery->deliverNext() && !$delivery->deliverNext());
        if ($acceptance === 'mail-chaos') {
            assert($db->query('SELECT count(*) FROM registration_confirmations WHERE attempts=2 AND last_error IS NULL AND sent_at IS NOT NULL')->fetchColumn() === 1);
        }
        $counts = [];
        foreach (['registration_groups','registrations','seat_allocations','registration_confirmations'] as $table) {
            $counts[$table] = $db->query("SELECT count(*) FROM $table")->fetchColumn();
            assert($counts[$table] === 1);
        }
        foreach ($workers as [,,$email]) {
            $inbox = json_decode(file_get_contents('http://mailpit:8025/api/v1/search?'.http_build_query(['query' => 'to:'.$email])), true, flags: JSON_THROW_ON_ERROR);
            $counts[$email] = count($inbox['messages']);
            assert($counts[$email] === (int)($email === $winner));
        }
        echo json_encode($counts)."\n";
        return;
    }
    $lost = ['owner', 'lost', 'lost@example.invalid', 'online'];
    $p = proc_open([PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, 'worker', ...$lost], [1 => ['file', '/dev/null', 'w']], $pipes);
    assert(proc_close($p) === 0);
    $mailCounts = static fn () => $db->query("SELECT split_part(delivery_key, ':', 1) AS kind, count(*)
        FROM registration_confirmations GROUP BY kind ORDER BY kind")->fetchAll(PDO::FETCH_KEY_PAIR);
    assert($mailCounts() === ['confirmation' => 4]);
    $event['startsAt'] = '2001-01-01T00:00:00+03:00';
    $projection->import($batch);
    $afterReschedule = $mailCounts();
    assert($afterReschedule === ['confirmation' => 4, 'event-change' => 4]);
    $group = $db->query("SELECT id FROM registration_groups WHERE command_key='lost'")->fetchColumn();
    assert(is_string($group) && sendRegistration(...$lost) === [200, ['groupId' => $group, 'status' => 'confirmed']]);
    assert(sendRegistration('owner', 'lost', 'changed@example.invalid', 'online') === [409, ['error' => 'key_conflict']]);
    assert(sendRegistration('owner', 'new', 'changed@example.invalid', 'online') === [409, ['error' => 'registration_closed']]);
    assert($mailCounts() === $afterReschedule);
    foreach (['registration_groups', 'registrations', 'seat_allocations'] as $table) {
        assert($db->query("SELECT count(*) FROM $table")->fetchColumn() === ($table === 'seat_allocations' ? 13 : 4));
    }
    echo "Команда API, конкуренция двух заказчиков и повтор после потери ответа проверены.\n";
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
