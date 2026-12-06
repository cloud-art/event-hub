<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\GroupPayment;
use App\Registration\PaidHold;
use GuzzleHttp\Client;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_NOTIFICATION_TEST') !== '1' || (int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная пустая база, двойник с дублями и включённые assertions.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
assert($db->query('SELECT count(*) FROM events')->fetchColumn() === 0);
$batch = EventBatch::parse(file_get_contents('http://export:8090/events'));
$event = 'print-studio';
$batch[$event] = array_replace($batch[$event], ['price' => '2.50','format' => 'onsite','hallCapacity' => 2,
    'registrationOpensAt' => '2000-01-01T12:00:00+03:00','startsAt' => '2100-01-01T12:00:00+03:00']);
(new EventProjection($db))->import($batch);
$gateway = new Client(['base_uri' => 'http://gateway:8080','timeout' => 3,'auth' => ['eventhub-shop',getenv('GATEWAY_SECRET')]]);
$hold = (new PaidHold($db))->reserve($event, 'owner', 'order', array_map(fn ($i) =>
    ['name' => "Участник $i",'email' => "u$i@example.invalid",'mode' => 'hall'], [1,2]));
$payment = (new GroupPayment($db, $gateway))->create($event, $hold);
$gateway->post("/v1/test/payments/$payment/succeed");
$deadline = microtime(true) + 15;
do {
    usleep(200000);
    $deliveries = json_decode((string) $gateway->get('/_admin/deliveries')->getBody(), true, flags: JSON_THROW_ON_ERROR);
    $groups = $db->query('SELECT count(*) FROM registration_groups')->fetchColumn();
} while ((count($deliveries) < 2 || !$groups) && microtime(true) < $deadline);
assert(count($deliveries) === 2);
$copies = array_column($deliveries, 'copy');
sort($copies);
assert($copies === ['duplicate','original'] && count(array_unique(array_column($deliveries, 'event_id'))) === 1);
foreach ($deliveries as $d) {
    assert($d['object_id'] === $payment && $d['status'] === 204 && $d['ms'] < 10000);
    printf("%s: HTTP %d, %d ms\n", $d['copy'], $d['status'], $d['ms']);
}
assert($db->query('SELECT outcome FROM gateway_notifications')->fetchAll(PDO::FETCH_COLUMN) === ['confirmed']);
assert($groups === 1 && $db->query('SELECT count(*) FROM registrations')->fetchColumn() === 2);
assert($db->query('SELECT count(*) FROM seat_allocations WHERE expires_at IS NULL')->fetchColumn() === 2);
assert($db->query('SELECT count(*) FROM registration_confirmations')->fetchColumn() === 2);
