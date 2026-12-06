<?php

require dirname(__DIR__).'/vendor/autoload.php';
$service = new App\Organizer\Participants(new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD')));
require_once __DIR__.'/worker-boundary.php';
while (true) {
    if (($argv[1] ?? '') !== '--once') {
        workerBoundary();
    }
    $worked = $service->prepareNext();
    if (($argv[1] ?? '') === '--once') {
        break;
    }
    if (!$worked) {
        sleep(1);
    }
}
