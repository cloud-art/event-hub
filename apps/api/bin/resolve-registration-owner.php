<?php

// Прежний интерфейс: resolve-registration-owner.php REGISTRATION_UUID ACCOUNT_ID.
require dirname(__DIR__).'/vendor/autoload.php';
App\Infrastructure\Console\BinScript::run('eventhub:resolve-registration-owner', ['arguments' => array_slice($argv ?? [], 1)]);
