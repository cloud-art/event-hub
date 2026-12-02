<?php

require dirname(__DIR__).'/vendor/autoload.php';
$service = new App\Organizer\Participants(new PDO(getenv('DB_DSN'),getenv('DB_USER'),getenv('DB_PASSWORD')));
while (true) {
    $worked = $service->prepareNext();
    if (($argv[1] ?? '') === '--once') break;
    if (!$worked) sleep(1);
}
