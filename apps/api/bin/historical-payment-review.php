<?php

// Прежний интерфейс: historical-payment-review.php report | apply подтверждённый-список.json
// (команда eventhub:historical-payment-review, коды выхода прежние).
require dirname(__DIR__).'/vendor/autoload.php';
App\Infrastructure\Console\BinScript::run('eventhub:historical-payment-review', ['arguments' => array_slice($argv ?? [], 1)]);
