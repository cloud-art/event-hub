<?php

use App\Account\VerificationDelivery;

require dirname(__DIR__).'/vendor/autoload.php';
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$delivery = new VerificationDelivery($db, getenv('SMTP_URL') ?: 'smtp://smtp:1025', (string) getenv('ACCOUNT_API_ORIGIN'));
while (true) {
    if (!$delivery->deliverNext()) sleep(1);
}
