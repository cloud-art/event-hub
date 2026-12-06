<?php

use App\Content\EventProjection;
use App\Registration\ConfirmationDelivery;
use App\Registration\FreeRegistration;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен изолированный стенд.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'evt_mail_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $ownerEmail = "$schema@example.invalid";
    $guestEmail = "guest-$ownerEmail";
    $owner = $db->prepare("INSERT INTO accounts(email,password_hash,verified_at) VALUES(?,'-',now()) RETURNING id");
    $owner->execute([$ownerEmail]);
    $event = ['id' => 'demo','published' => true,'format' => 'online','price' => '0','title' => 'Встреча','venue' => 'Зал',
        'registrationOpensAt' => '2000-01-01T12:00:00+00:00','startsAt' => '2100-01-01T12:00:00+00:00','timezone' => 'UTC'];
    $projection->import([$event]);
    (new FreeRegistration($db))->register('demo', (string)$owner->fetchColumn(), 'order', [
        ['name' => 'Заказчик','email' => $ownerEmail,'mode' => 'online'],['name' => 'Коллега','email' => $guestEmail,'mode' => 'online']]);
    $db->exec("UPDATE registration_confirmations SET sent_at=now()");
    $count = fn () => $db->query('SELECT count(*) FROM registration_confirmations WHERE change_recipient IS NOT NULL')->fetchColumn();
    $event['title'] = 'Новое название';
    $projection->import([$event]);
    assert($count() === 0);
    foreach (['startsAt' => '2100-01-02T12:00:00+00:00','venue' => 'Другая площадка'] as $key => $value) {
        $event[$key] = $value;
        $projection->import([$event]);
        $projection->import([$event]);
    }
    assert($count() === 4);
    assert((new ConfirmationDelivery($db, 'smtp://127.0.0.1:1'))->deliverNext());
    assert($db->query('SELECT count(*) FROM registration_confirmations WHERE change_recipient IS NOT NULL AND sent_at IS NULL')->fetchColumn() === 4);
    $db->exec('UPDATE registration_confirmations SET available_at=now() WHERE change_recipient IS NOT NULL');
    $delivery = new ConfirmationDelivery($db, 'smtp://127.0.0.1:2525');
    for ($i = 0; $i < 4; ++$i) {
        assert($delivery->deliverNext());
    }
    assert(!$delivery->deliverNext());
    $inbox = json_decode(file_get_contents('http://127.0.0.1:8025/api/v1/messages'), true, flags:JSON_THROW_ON_ERROR);
    $sent = [];
    foreach ($inbox['messages'] as $m) {
        if ($m['Subject'] === 'Изменение мероприятия') {
            $sent[] = $m['To'][0]['Address'];
        }
    }
    $counts = array_count_values($sent);
    assert($counts[$ownerEmail] === 2 && $counts[$guestEmail] === 2);
    echo "Письма о двух изменениях, получатели, повтор импорта и восстановление SMTP проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
