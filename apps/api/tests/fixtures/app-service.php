<?php

/**
 * Сервис из контейнера ядра для тестов (refactor-api-payments-module 4.2): контроллеры больше не создают
 * зависимости сами, поэтому тест получает их так же, как маршрут.
 *
 * На каждый вызов собирается новое ядро (кеш контейнера var/cache/test), а значит — своя ConnectionFactory
 * и своё соединение, как у прежнего вызова `new Controller()` без аргументов. Окружение (DB_DSN, PGOPTIONS,
 * GATEWAY_*) читается при подключении и обращении, поэтому putenv в тесте до вызова действует как раньше.
 *
 * @template T of object
 * @param class-string<T> $id
 * @return T
 */
function appService(string $id): object
{
    static $warmed = false;
    if (!$warmed) {
        // Контейнер компилируется (с отражением всех классов src/) в отдельном процессе, как при сборке образа:
        // процесс теста загружает только готовый кеш и не подгружает классы, которые тест подменяет сам
        // (например, class_alias для RegistrationMail в payment-withdrawal-order.php).
        exec(escapeshellarg(PHP_BINARY).' -r '.escapeshellarg('require '.var_export(dirname(__DIR__, 2).'/vendor/autoload.php', true)
            .'; (new App\Kernel("test", false))->boot();'), $out, $code);
        assert($code === 0);
        $warmed = true;
    }
    $kernel = new App\Kernel('test', false);
    $kernel->boot();
    $service = $kernel->getContainer()->get($id);
    assert($service instanceof $id);
    return $service;
}
