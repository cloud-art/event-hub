<?php

namespace App\Infrastructure\Console;

use App\Kernel;
use Symfony\Component\Console\CommandLoader\CommandLoaderInterface;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\ConsoleOutput;

/**
 * Прежние bin/*.php — обёртки над командами bin/console.
 *
 * Команда выполняется без приложения Console: вывод, коды выхода и необработанные исключения
 * остаются такими же, как у скрипта до переноса. Аргументы вызывающего процесса команда получает только
 * через $parameters, которые обёртка формирует сама из прежнего интерфейса скрипта.
 * На успехе управление возвращается вызывающему коду (скрипт может быть подключён через require).
 */
final class BinScript
{
    /**
     * @param array<string, mixed> $parameters аргументы и опции команды (например, ['--once' => true]);
     *                                         обёртка передаёт их явно, а не разбирает argv вызывающего процесса
     */
    public static function run(string $command, array $parameters = []): void
    {
        $kernel = new Kernel(getenv('APP_ENV') ?: 'prod', false);
        $kernel->boot();
        // FrameworkBundle при загрузке ставит обработчики ErrorHandler; прежний скрипт работал
        // со стандартными обработчиками PHP (формат необработанного исключения, код 255).
        set_error_handler(null);
        set_exception_handler(null);
        $loader = $kernel->getContainer()->get('console.command_loader');
        assert($loader instanceof CommandLoaderInterface);
        $input = new ArrayInput($parameters);
        $input->setInteractive(false);
        $code = $loader->get($command)->run($input, new ConsoleOutput());
        if ($code !== 0) {
            exit($code);
        }
    }
}
