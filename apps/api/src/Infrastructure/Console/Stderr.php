<?php

namespace App\Infrastructure\Console;

use Symfony\Component\Console\Output\ConsoleOutputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Поток ошибок команды: stderr консоли или тот же вывод, если отдельного потока нет (например, в тесте).
 */
final class Stderr
{
    public static function of(OutputInterface $output): OutputInterface
    {
        return $output instanceof ConsoleOutputInterface ? $output->getErrorOutput() : $output;
    }
}
