<?php

use App\Tests\Manifest;

require dirname(__DIR__, 2).'/vendor/autoload.php';

// Раннер не запускается, если манифест расходится с содержимым tests/.
try {
    Manifest::load(dirname(__DIR__));
} catch (UnexpectedValueException $error) {
    fwrite(STDERR, $error->getMessage()."\n");
    exit(1);
}
