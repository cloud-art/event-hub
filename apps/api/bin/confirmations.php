<?php

use App\Registration\ConfirmationDelivery;

require dirname(__DIR__).'/vendor/autoload.php';
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$delivery = new ConfirmationDelivery($db, getenv('SMTP_URL') ?: 'smtp://smtp:1025');
require_once __DIR__.'/worker-boundary.php';
for (;;) {
    workerBoundary();
    if (!$delivery->deliverNext()) {
        sleep(1);
    }
}
