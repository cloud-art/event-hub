<?php

// Прежний интерфейс: payment-review.php list|notify (команда eventhub:payment-review, коды выхода прежние).
require dirname(__DIR__).'/vendor/autoload.php';
App\Infrastructure\Console\BinScript::run('eventhub:payment-review', ['arguments' => array_slice($argv ?? [], 1)]);
