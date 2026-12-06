<?php

use App\Registration\RegistrationFlags;

require dirname(__DIR__).'/vendor/autoload.php';
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$flags = new RegistrationFlags($db);
require_once __DIR__.'/worker-boundary.php';
$once = in_array('--once', $argv ?? [], true);
do {
    if (!$once) {
        workerBoundary();
    }
    try {
        $flags->sync(getenv('UNLEASH_FEATURES_URL') ?: 'http://unleash:4242/api/client/features', (string) getenv('UNLEASH_CLIENT_TOKEN'));
    } catch (Throwable) {
        fwrite(STDERR, "Не удалось обновить конфигурацию допуска. Последний снимок сохранён.\n");
        if ($once) {
            exit(1);
        }
    }
    if ($once) {
        break;
    }
    sleep(15);
} while (true);
