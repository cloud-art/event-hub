<?php

use App\Content\EventProjection;
use App\Content\LocalEventSource;

require dirname(__DIR__).'/vendor/autoload.php';
try {
    $events = LocalEventSource::read();
    $projection = new EventProjection();
    $projection->migrate();
    $projection->import($events);
    printf("Импортировано мероприятий: %d\n", count($events));
} catch (Throwable $error) {
    fwrite(STDERR, "Ошибка подготовки: ".$error->getMessage()."\n");
    exit(1);
}
