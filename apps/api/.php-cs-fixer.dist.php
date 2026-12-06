<?php

use PhpCsFixer\Config;
use PhpCsFixer\Finder;

return (new Config())
    ->setRules(['@PSR12' => true])
    ->setFinder((new Finder())->in([
        __DIR__ . '/src',
        __DIR__ . '/public',
        __DIR__ . '/bin',
        __DIR__ . '/tests',
    ])->append([__FILE__]))
    ->setUsingCache(false);
