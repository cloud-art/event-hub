<?php

use App\Content\EventBatch;
use App\Content\EventProjection;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db->exec('CREATE TEMP TABLE events (LIKE public.events INCLUDING ALL)');
$db->exec('CREATE TEMP TABLE bitrix_import_receipts (LIKE public.bitrix_import_receipts INCLUDING ALL)');
$projection = new EventProjection($db);
$batch = EventBatch::parse(file_get_contents('http://export:8090/events'));
$event = $batch['print-studio'];
$event['contentRevision'] = hash('sha256', 'registration-terms');
$event['price'] = '0.00';
$event['streamUrl'] = 'https://stream.example.invalid/private-test';
$event['registrationOpensAt'] = '2027-03-01T09:00:00+03:00';
$import = static function ($item) use ($projection) {
    $projection->import(EventBatch::parse(json_encode([$item], JSON_THROW_ON_ERROR)));
};
$open = static function ($time) use ($db) {
    $q = $db->prepare("SELECT free_registration_open(published, content, ?) FROM events WHERE id='print-studio'");
    $q->execute([$time]);
    return $q->fetchColumn();
};
$import($event);
assert($db->query("SELECT revision FROM pg_temp.bitrix_import_receipts WHERE event_id='print-studio'")->fetchColumn() === $event['contentRevision']);
assert(!$open('2027-03-01T05:59:59Z') && $open('2027-03-01T06:00:00Z'));
assert(!$open($event['startsAt']));
assert($db->query('SELECT stream_url FROM events')->fetchColumn() === $event['streamUrl']);
foreach ([$projection->published(), $projection->find('print-studio')] as $public) {
    $body = json_encode($public, JSON_UNESCAPED_SLASHES);
    assert(!str_contains($body, 'streamUrl') && !str_contains($body, $event['streamUrl']));
}
foreach ([null, '1.50'] as $price) {
    $event['price'] = $price;
    $import($event);
    assert(!$open('2027-03-01T06:00:00Z'));
}
echo "Границы записи, цена и закрытая ссылка проверены.\n";
