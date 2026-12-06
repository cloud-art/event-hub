<?php

use App\Content\EventProjection;
use App\Registration\PaidHold;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен изолированный стенд.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'refund_mail_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
$job = null;
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    putenv('GATEWAY_SECRET=test');
    putenv('GATEWAY_URL=http://127.0.0.1:1');
    $projection = new EventProjection($db);
    $projection->migrate();
    $projection->import([['id' => 'demo','published' => true,'format' => 'onsite','price' => '2.00','hallCapacity' => 1,
        'registrationOpensAt' => '2000-01-01T12:00:00+00:00','startsAt' => '2100-01-01T12:00:00+00:00']]);
    $email = "$schema@example.invalid";
    $owner = $db->prepare("INSERT INTO accounts(email,password_hash,verified_at) VALUES(?,'-',now()) RETURNING id");
    $owner->execute([$email]);
    $holds = new PaidHold($db);
    $hold = $holds->reserve('demo', (string)$owner->fetchColumn(), 'order', [['name' => 'Заказчик','email' => $email,'mode' => 'hall']]);
    assert($holds->beginPayment('demo', $hold));
    $db->prepare('UPDATE paid_payment_attempts SET gateway_payment_id=gen_random_uuid(), captured_at=now() WHERE hold_id=?')->execute([$hold]);
    $refund = $db->query("INSERT INTO payment_refunds(payment_id,refund_id,request_body)
        SELECT gateway_payment_id,gen_random_uuid(),'{}' FROM paid_payment_attempts RETURNING refund_id")->fetchColumn();
    foreach ([1,2525] as $port) {
        putenv("SMTP_URL=smtp://127.0.0.1:$port");
        $db->exec('UPDATE payment_refunds SET mail_available_at=now()');
        $job = proc_open([PHP_BINARY,dirname(__DIR__).'/bin/payment-refunds.php'], [], $pipes);
        $predicate = $port === 1 ? "mail_available_at>now() AND mail_sent_at IS NULL" : 'mail_sent_at IS NOT NULL';
        for ($i = 0; $i < 80 && !$db->query("SELECT $predicate FROM payment_refunds")->fetchColumn(); ++$i) {
            usleep(50000);
        }
        assert($db->query("SELECT $predicate FROM payment_refunds")->fetchColumn());
        proc_terminate($job);
        proc_close($job);
        $job = null;
    }
    $inbox = json_decode(file_get_contents('http://127.0.0.1:8025/api/v1/messages'), true, flags:JSON_THROW_ON_ERROR);
    $mine = array_filter($inbox['messages'], fn ($m) => array_column($m['To'], 'Address') === [$email]);
    assert(count($mine) === 1 && reset($mine)['Subject'] === 'Оплата возвращена');
    assert($db->query('SELECT refund_id FROM payment_refunds')->fetchAll(PDO::FETCH_COLUMN) === [$refund]);
    echo "Один возврат и одно письмо через настроенный SMTP после ошибки отправки.\n";
} finally {
    if (is_resource($job)) {
        proc_terminate($job);
        proc_close($job);
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
