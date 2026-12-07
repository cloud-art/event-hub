<?php

// Сверка `bin/console debug:router --format=json` с config/routes.yaml: имена, пути, методы,
// контроллеры, значения по умолчанию и ограничения. Запуск из apps/api:
// php bin/console debug:router --format=json | php <путь>/routes-check.php
require getcwd().'/vendor/autoload.php';
$declared = Symfony\Component\Yaml\Yaml::parseFile(getcwd().'/config/routes.yaml');
$actual = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
$errors = [];
if (array_keys($declared) !== array_keys($actual)) {
    $errors[] = 'Имена или порядок маршрутов различаются.';
}
foreach ($declared as $name => $route) {
    $got = $actual[$name] ?? null;
    if ($got === null) {
        continue;
    }
    $defaults = ['_controller' => $route['controller']] + ($route['defaults'] ?? []);
    $checks = [
        'path' => [$route['path'], $got['path']],
        'methods' => [implode('|', $route['methods']), $got['method']],
        'defaults' => [$defaults, array_intersect_key($got['defaults'], $defaults) + array_diff_key($got['defaults'], $defaults)],
        'requirements' => [$route['requirements'] ?? [], is_array($got['requirements']) ? $got['requirements'] : []],
    ];
    foreach ($checks as $field => [$want, $have]) {
        if (is_array($want)) {
            ksort($want);
            ksort($have);
        }
        if ($want != $have) {
            $errors[] = "$name.$field: ".json_encode($want, JSON_UNESCAPED_UNICODE).' != '.json_encode($have, JSON_UNESCAPED_UNICODE);
        }
    }
}
if ($errors) {
    fwrite(STDERR, implode("\n", $errors)."\n");
    exit(1);
}
printf("Маршрутов: %d; debug:router совпадает с config/routes.yaml.\n", count($declared));
