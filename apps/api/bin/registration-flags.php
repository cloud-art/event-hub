<?php

// Прежний интерфейс: --once в любом месте аргументов, остальные аргументы не учитываются.
require dirname(__DIR__).'/vendor/autoload.php';
App\Infrastructure\Console\BinScript::run('eventhub:registration-flags', in_array('--once', $argv ?? [], true) ? ['--once' => true] : []);
