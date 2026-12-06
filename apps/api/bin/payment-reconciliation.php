<?php

require dirname(__DIR__).'/vendor/autoload.php';
$secret = getenv('GATEWAY_SECRET');
if (!$secret) {
    throw new RuntimeException('Не задан GATEWAY_SECRET.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$gateway = new GuzzleHttp\Client(['base_uri' => getenv('GATEWAY_URL') ?: 'http://gateway:8080','auth' => [getenv('GATEWAY_SHOP_ID') ?: 'eventhub-shop',$secret]]);
$worker = new App\Registration\PaymentReconciliation($db, $gateway);
require_once __DIR__.'/worker-boundary.php';
for (;;) {
    workerBoundary();
    if (!$worker->processNext()) {
        sleep(1);
    }
}
