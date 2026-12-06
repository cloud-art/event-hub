<?php

use App\Content\EventProjection;
use App\Registration\FreeRegistration;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужна изолированная база и включённые assertions');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db->exec("SET statement_timeout='15s'");
if (isset($argv[1])) {
    if ($argv[1] === 'free') {
        (new FreeRegistration($db))->register('free', '1', 'free', json_decode($argv[2], true, flags: JSON_THROW_ON_ERROR));
    } else {
        $db->beginTransaction();
        $result = (new PaymentNotifications($db))->applyStatus('payment.succeeded', json_decode($argv[2], true, flags: JSON_THROW_ON_ERROR));
        assert($result === 'confirmed');
        $db->commit();
    }
    exit;
}

$schema = 'owner_order_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
$jobs = [];
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    foreach (['free' => '0', 'paid' => '10'] as $event => $price) {
        $projection->import([['id' => $event, 'published' => true, 'format' => 'online', 'price' => $price,
            'registrationOpensAt' => '2000-01-01T12:00:00Z', 'startsAt' => '2100-01-01T12:00:00Z']]);
    }
    $emails = $db->query("SELECT email, hashtextextended(email COLLATE \"C\", 5641) AS key
        FROM (VALUES ('a@example.invalid'), ('b@example.invalid')) AS p(email) ORDER BY key")->fetchAll(PDO::FETCH_KEY_PAIR);
    $rows = array_map(fn ($email) => ['name' => $email, 'email' => $email, 'mode' => 'online'], array_keys($emails));
    $reverse = array_reverse($rows);
    foreach ($reverse as $i => $person) {
        $reverse[$i]['email'] = strtoupper($person['email']);
    }
    $paid = new PaidHold($db);
    $hold = $paid->reserve('paid', '2', 'paid', $reverse);
    assert($paid->beginPayment('paid', $hold));
    $captured = $db->query("SELECT to_char(reserved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')
        FROM paid_hold_requests")->fetchColumn();
    $payment = ['id' => $db->query('SELECT gen_random_uuid()')->fetchColumn(), 'paid' => true, 'status' => 'succeeded',
        'captured_at' => $captured, 'amount' => ['currency' => 'RUB', 'value' => '20.00'],
        'metadata' => ['order_id' => $hold]];

    $db->beginTransaction();
    [$first, $second] = array_values($emails);
    $db->prepare('SELECT pg_advisory_xact_lock(?)')->execute([$first]);
    foreach (['free' => $rows, 'paid' => $payment] as $event => $input) {
        $jobs[] = proc_open(
            [PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, $event, json_encode($input, JSON_THROW_ON_ERROR)],
            [],
            $pipes,
            env_vars: array_merge(getenv(), ['PGOPTIONS' => "-c search_path=$schema", 'PGAPPNAME' => $schema])
        );
    }
    $waiting = $db->prepare("SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a USING(pid)
        WHERE a.application_name=? AND l.locktype='advisory' AND NOT l.granted");
    $deadline = microtime(true) + 8;
    do {
        $db->query('SELECT pg_stat_clear_snapshot()');
        $waiting->execute([$schema]);
        $blocked = (int) $waiting->fetchColumn();
        if ($blocked === 2) {
            break;
        }
        usleep(10000);
    } while (microtime(true) < $deadline);
    assert($blocked === 2);
    $probe = $db->prepare('SELECT pg_try_advisory_xact_lock(?)::integer');
    $probe->execute([$second]);
    assert((int) $probe->fetchColumn() === 1, 'До получения первого ключа ни одна группа не должна удерживать второй');
    $db->commit();
    while ($jobs) {
        assert(proc_close(array_pop($jobs)) === 0);
    }
    assert((int) $db->query('SELECT count(*) FROM registrations')->fetchColumn() === 4);
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    foreach ($jobs as $job) {
        proc_close($job);
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
