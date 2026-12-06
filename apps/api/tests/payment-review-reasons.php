<?php

use App\Content\EventProjection;
use App\Registration\PaidHold;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны изолированные PostgreSQL, Mailpit и включённые проверки.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'review_'.bin2hex(random_bytes(6));
$recipient = "$schema@example.invalid";
$dir = sys_get_temp_dir().'/'.$schema;
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    putenv("PAYMENT_REVIEW_STATE_DIR=$dir");
    putenv("PAYMENT_REVIEW_EMAIL=$recipient");
    $projection = new EventProjection($db);
    $projection->migrate();
    $event = ['id' => 'review','published' => true,'format' => 'onsite','price' => '2.00','hallCapacity' => 1,
        'registrationOpensAt' => '2000-01-01T12:00:00+00:00','startsAt' => '2100-01-01T12:00:00+00:00'];
    $projection->import([$event]);
    $holds = new PaidHold($db);
    $hold = $holds->reserve('review', '1', 'review', [['name' => 'Тест','email' => 'p@example.invalid','mode' => 'hall']]);
    assert($holds->beginPayment('review', $hold));
    $holds->authorizeSend('review', $hold);
    $db->prepare('UPDATE paid_hold_requests SET withdrawal_requested_at=now() WHERE hold_id=?')->execute([$hold]);
    $call = static function (string $mode): string {
        $process = proc_open([PHP_BINARY, dirname(__DIR__).'/bin/payment-review.php', $mode], [1 => ['pipe','w']], $pipes);
        $output = stream_get_contents($pipes[1]);
        fclose($pipes[1]);
        assert(proc_close($process) === 0);
        return $output;
    };
    assert(json_decode($call('list'), true)[0]['code'] === 'missing_payment_id');
    $call('notify');
    $payment = $db->query('SELECT gen_random_uuid()')->fetchColumn();
    $db->prepare('UPDATE paid_payment_attempts SET gateway_payment_id=? WHERE hold_id=?')->execute([$payment,$hold]);
    $payload = json_encode(['object' => ['metadata' => ['order_id' => $hold],'id' => $payment]], JSON_THROW_ON_ERROR);
    $insert = $db->prepare("INSERT INTO gateway_notifications VALUES(gen_random_uuid(),?,now(),'withdrawal_time_conflict')");
    $insert->execute([$payload]);
    $insert->execute([$payload]);
    $list = $call('list');
    assert(!str_contains($list, $hold) && !str_contains($list, $payment));
    assert(array_column(json_decode($list, true), 'code') === ['withdrawal_time_conflict']);
    $call('notify');
    $db->prepare("UPDATE paid_payment_attempts SET reconcile_outcome='withdrawal_time_conflict' WHERE hold_id=?")->execute([$hold]);
    $db->exec('DELETE FROM gateway_notifications');
    assert($call('list') === $list);
    $call('notify');
    $result = file_get_contents('http://mailpit:8025/api/v1/search?'.http_build_query(['query' => 'to:'.$recipient]));
    assert(count(json_decode($result, true, flags: JSON_THROW_ON_ERROR)['messages']) === 2);
    echo "Две причины, два письма, повтор без дубликата.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
    foreach (glob($dir.'/*') ?: [] as $receipt) {
        unlink($receipt);
    }
    if (is_dir($dir)) {
        rmdir($dir);
    }
}
