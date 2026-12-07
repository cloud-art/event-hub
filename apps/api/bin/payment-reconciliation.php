<?php

require dirname(__DIR__).'/vendor/autoload.php';
App\Infrastructure\Console\BinScript::run('eventhub:payment-reconciliation');
