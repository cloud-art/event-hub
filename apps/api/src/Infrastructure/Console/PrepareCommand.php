<?php

namespace App\Infrastructure\Console;

use App\Content\EventProjection;
use App\Content\LocalEventSource;
use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Локальный каталог (make up): миграции проекции и импорт временного источника. Прежний bin/prepare.php.
 */
#[AsCommand('eventhub:prepare', 'Применить миграции и импортировать временный источник локального каталога')]
final class PrepareCommand extends Command
{
    public function __construct(private ConnectionFactory $connections)
    {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        try {
            $events = LocalEventSource::read();
            $projection = new EventProjection($this->connections->connection());
            $projection->migrate();
            $projection->import($events);
            $output->writeln(sprintf('Импортировано мероприятий: %d', count($events)), OutputInterface::OUTPUT_RAW);
        } catch (\Throwable $error) {
            Stderr::of($output)->writeln('Ошибка подготовки: '.$error->getMessage(), OutputInterface::OUTPUT_RAW);
            return 1;
        }
        return 0;
    }
}
