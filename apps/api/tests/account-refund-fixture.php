<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\GroupPayment;
use App\Registration\PaidHold;
use GuzzleHttp\Client;

require dirname(__DIR__).'/vendor/autoload.php';
$password = getenv('E2E_PAYER_PASSWORD');
if (getenv('ISOLATED_REFUND_TEST') !== '1' || !$password) {
    throw new RuntimeException('Нужен отдельный стенд.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
if ($db->query("SELECT to_regclass('paid_hold_requests') IS NOT NULL")->fetchColumn()) {
    throw new RuntimeException('Нужна новая пустая база.');
}
$projection = new EventProjection($db);
$projection->migrate();
$batch = EventBatch::parse(json_encode([[
    'id' => 'paid-lesson','title' => 'Проверка возврата','published' => true,'format' => 'onsite','price' => '2.55','hallCapacity' => 2,
    'city' => 'Москва','venue' => 'Зал','description' => 'Тестовая встреча','program' => [],'speakers' => [],'timezone' => 'Europe/Moscow',
    'startsAt' => '2100-01-01T12:00:00+03:00','registrationOpensAt' => '2000-01-01T12:00:00+03:00',
]], JSON_THROW_ON_ERROR));
$projection->import($batch);
$insert = $db->prepare("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('payer@example.invalid',?,now()) RETURNING id");
$insert->execute([password_hash($password, PASSWORD_DEFAULT)]);
$hold = (new PaidHold($db))->reserve('paid-lesson', (string)$insert->fetchColumn(), 'order', array_map(fn ($n) =>
    ['name' => "Участник $n",'email' => "u$n@example.invalid",'mode' => 'hall'], [1,2]));
$gateway = new Client(['base_uri' => 'http://gateway:8080','auth' => ['eventhub-shop',getenv('GATEWAY_SECRET')]]);
(new GroupPayment($db, $gateway))->create('paid-lesson', $hold);
$db->prepare("UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes' WHERE hold_id=?")->execute([$hold]);
$db->prepare("UPDATE seat_allocations SET expires_at=expires_at-interval '20 minutes' WHERE allocation_key=?")->execute([$hold]);
$batch['paid-lesson']['hallCapacity'] = 1;
$projection->import($batch);
