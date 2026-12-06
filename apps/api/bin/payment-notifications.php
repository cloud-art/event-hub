<?php

require dirname(__DIR__).'/vendor/autoload.php';
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$worker = new App\Registration\PaymentNotifications($db);
require_once __DIR__.'/worker-boundary.php';
for (;;) {
    workerBoundary();
    if (!$worker->processNext()) {
        sleep(1);
    }
}
