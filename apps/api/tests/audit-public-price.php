<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\PaidHold;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1 || !ini_get('assert.exception')) {
    throw new RuntimeException('Нужны отдельная тестовая БД и включённые проверки assert.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'audit_price_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $card = ['id' => 'session','title' => 'Встреча','startsAt' => '2100-01-01T10:00:00+00:00','timezone' => 'UTC',
        'registrationOpensAt' => '2000-01-01T10:00:00+00:00','city' => 'Москва','venue' => 'Зал','published' => true,
        'format' => 'onsite','hallCapacity' => 2,'program' => [],'speakers' => [],'description' => 'Описание'];
    $import = fn ($price) => $projection->import(EventBatch::parse(json_encode([['price' => $price] + $card], JSON_THROW_ON_ERROR)));
    $service = new PaidHold($db);
    $holds = [];
    foreach (['125.000','125.00'] as $i => $price) {
        $import($price);
        assert($projection->find('session')['price'] === $price);
        $holds[] = $service->reserve('session', '1', "hold-$i", [['name' => 'Коллега','email' => "p$i@example.invalid",'mode' => 'hall']]);
    }
    try {
        $import('125.001');
        throw new RuntimeException('Принята дробная копейка.');
    } catch (UnexpectedValueException) {
    }
    assert($projection->find('session')['price'] === '125.00');
    $import('0');
    assert($projection->find('session')['price'] === '0');
    $amount = $db->prepare('SELECT request_body FROM paid_payment_attempts WHERE hold_id=?');
    foreach ($holds as $hold) {
        assert($service->beginPayment('session', $hold));
        $amount->execute([$hold]);
        assert(json_decode($amount->fetchColumn(), true, flags:JSON_THROW_ON_ERROR)['amount'] === ['value' => '125.00','currency' => 'RUB']);
    }
    echo "Цена обеих броней сохранилась после переимпорта.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
