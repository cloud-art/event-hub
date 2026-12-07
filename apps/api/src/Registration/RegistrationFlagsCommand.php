<?php

namespace App\Registration;

use App\Infrastructure\Console\Stderr;
use App\Infrastructure\Database\ConnectionFactory;
use App\Infrastructure\Worker\LoopCommand;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Снимок флагов допуска Unleash (bin/registration-flags.php).
 *
 * Без --once — фоновый процесс: обновление каждые 15 с, ошибка обновления оставляет последний снимок.
 * С --once — одно обновление без границы поколения; код 1, если обновить не удалось.
 */
#[AsCommand('eventhub:registration-flags', 'Обновить снимок флагов допуска к записи из Unleash')]
final class RegistrationFlagsCommand extends LoopCommand
{
    private const FAILED = 'Не удалось обновить конфигурацию допуска. Последний снимок сохранён.';

    public function __construct(private ConnectionFactory $connections)
    {
        parent::__construct($connections);
    }

    protected function configure(): void
    {
        $this->addOption('once', null, InputOption::VALUE_NONE, 'Одно обновление; код 1 при ошибке');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        if (!$input->getOption('once')) {
            return parent::execute($input, $output);
        }
        return $this->sync($this->connections->connection(), $output) ? 0 : 1;
    }

    protected function idleSeconds(): int
    {
        return 15;
    }

    protected function step(\PDO $db, OutputInterface $output): bool
    {
        $this->sync($db, $output);
        return false;
    }

    private function sync(\PDO $db, OutputInterface $output): bool
    {
        try {
            (new RegistrationFlags($db))->sync(
                getenv('UNLEASH_FEATURES_URL') ?: 'http://unleash:4242/api/client/features',
                (string) getenv('UNLEASH_CLIENT_TOKEN')
            );
            return true;
        } catch (\Throwable) {
            Stderr::of($output)->writeln(self::FAILED, OutputInterface::OUTPUT_RAW);
            return false;
        }
    }
}
