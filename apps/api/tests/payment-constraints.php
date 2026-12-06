<?php

use App\Content\EventProjection;
use App\Registration\PaidHold;

require dirname(__DIR__).'/vendor/autoload.php';
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'payment_keys_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $projection->import([['id' => 'lesson','published' => true,'price' => '2.50','format' => 'online',
        'startsAt' => '2100-01-01T12:00:00Z','registrationOpensAt' => '2000-01-01T12:00:00Z']]);
    $holds = new PaidHold($db);
    foreach (['one','two'] as $owner) {
        $id = $holds->reserve('lesson', $owner, 'order', [['name' => 'Коллега','email' => "$owner@example.invalid",'mode' => 'online']]);
        $holds->beginPayment('lesson', $id);
    }
    $db->exec("UPDATE paid_payment_attempts SET gateway_payment_id=gen_random_uuid(), captured_at=now()");
    $db->exec("INSERT INTO registration_groups(event_id,booker_id,paid_hold_id,request_hash)
        SELECT event_id,booker_id,hold_id,request_hash FROM paid_hold_requests WHERE booker_id='one'");
    $db->exec("INSERT INTO gateway_notifications(event_id,payload) VALUES(gen_random_uuid(),'{}')");
    $db->exec("INSERT INTO payment_refunds(payment_id,request_body)
        SELECT p.gateway_payment_id,json_build_object('payment_id',p.gateway_payment_id,'amount',p.request_body::json->'amount')::text
        FROM paid_payment_attempts p");
    $db->exec('UPDATE payment_refunds SET refund_id=gen_random_uuid()');
    $probe = function (string $sql) use ($db): ?string {
        $db->beginTransaction();
        try {
            $db->exec($sql);
            return null;
        } catch (PDOException $error) {
            return $error->getCode();
        } finally {
            $db->rollBack();
        }
    };
    foreach ([
        'команда брони' => "INSERT INTO paid_hold_requests(event_id,booker_id,command_key,request_hash,reason)
            VALUES('lesson','one','order','hash','insufficient')",
        'ID брони' => "INSERT INTO paid_hold_requests SELECT event_id,booker_id,'other',request_hash,hold_id,reason,participants,
            unit_price,reserved_at,expires_at FROM paid_hold_requests WHERE booker_id='one'",
        'попытка по брони' => 'INSERT INTO paid_payment_attempts(hold_id) SELECT hold_id FROM paid_payment_attempts LIMIT 1',
        'ID платежа шлюза' => 'UPDATE paid_payment_attempts SET gateway_payment_id=(SELECT gateway_payment_id FROM paid_payment_attempts LIMIT 1)',
        'ID уведомления' => 'INSERT INTO gateway_notifications(event_id,payload) SELECT event_id,payload FROM gateway_notifications',
        'группа по брони' => 'INSERT INTO registration_groups(event_id,booker_id,paid_hold_id,request_hash)
            SELECT event_id,booker_id,paid_hold_id,request_hash FROM registration_groups',
        'полный возврат по платежу' => 'INSERT INTO payment_refunds(payment_id,request_body) SELECT payment_id,request_body FROM payment_refunds LIMIT 1',
        'ключ операции возврата' => 'UPDATE payment_refunds SET operation_key=(SELECT operation_key FROM payment_refunds LIMIT 1)',
        'ID возврата шлюза' => 'UPDATE payment_refunds SET refund_id=(SELECT refund_id FROM payment_refunds LIMIT 1)',
    ] as $name => $sql) {
        $code = $probe($sql);
        if ($code !== '23505') {
            throw new RuntimeException("$name: ожидалось нарушение уникальности, получено ".($code ?? 'успех'));
        }
        echo "$name: $code\n";
    }
    if ($probe("UPDATE paid_hold_requests SET expires_at=reserved_at+interval '16 minutes'") !== '23514') {
        throw new RuntimeException('База не отклонила неверный срок брони.');
    }
    $invalid = [
        ['paid_payment_attempts','payment_outcomes_exclusive','SET nonpayment_confirmed_at=now()',
            'captured_at IS NOT NULL AND nonpayment_confirmed_at IS NOT NULL'],
        ['payment_refunds','refund_mail_requires_result','SET refund_id=NULL,mail_sent_at=now()',
            'refund_id IS NULL AND mail_sent_at IS NOT NULL'],
    ];
    foreach ($invalid as [$table,$name,$update,$condition]) {
        if ($probe("UPDATE $table $update") !== '23514') {
            throw new RuntimeException("Нет защиты: $name");
        }
        // Имитируем базу до миграции. Даже неудачный тест не оставляет изменения схемы или данных.
        $db->beginTransaction();
        try {
            $db->exec("ALTER TABLE $table DROP CONSTRAINT $name");
            $db->exec("UPDATE $table $update");
            $db->exec('SAVEPOINT before_migration');
            try {
                $projection->migrate();
                throw new RuntimeException("Миграция пропустила противоречие: $name");
            } catch (PDOException $error) {
                if ($error->getCode() !== '23514' || !str_contains($error->getMessage(), $name)) {
                    throw $error;
                }
                $db->exec('ROLLBACK TO SAVEPOINT before_migration');
            }
            if ($db->query("SELECT count(*) FROM $table WHERE $condition")->fetchColumn() !== 2) {
                throw new RuntimeException("Не сохранились исходные строки: $name");
            }
        } finally {
            $db->rollBack();
        }
        echo "$name: новая запись и миграция со старыми противоречиями отклонены.\n";
    }
    foreach ([
        'UPDATE paid_payment_attempts SET captured_at=NULL,nonpayment_confirmed_at=now()',
        'UPDATE paid_payment_attempts SET captured_at=NULL,nonpayment_confirmed_at=NULL',
        'UPDATE payment_refunds SET mail_sent_at=now()',
        'UPDATE payment_refunds SET refund_id=NULL,mail_sent_at=NULL',
    ] as $sql) {
        if ($probe($sql) !== null) {
            throw new RuntimeException("Отклонено допустимое состояние: $sql");
        }
    }
    $projection->migrate();
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
