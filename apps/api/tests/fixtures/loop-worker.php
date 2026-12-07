<?php

// Пробный фоновый процесс для tests/loop-command.php. Шаг пишет строку в loop_probe и файл step-<n>
// в текущем каталоге; при файле block шаг ждёт файла finish (имитация долгой операции).
use App\Infrastructure\Database\ConnectionFactory;
use App\Infrastructure\Worker\LoopCommand;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\ConsoleOutput;
use Symfony\Component\Console\Output\OutputInterface;

require dirname(__DIR__, 2).'/vendor/autoload.php';

final class ProbeLoop extends LoopCommand
{
    private int $steps = 0;

    protected function step(PDO $db, OutputInterface $output): bool
    {
        $db->exec('CREATE TABLE IF NOT EXISTS loop_probe (n serial PRIMARY KEY)');
        if (is_file('block')) {
            touch('busy');
            while (!is_file('finish')) {
                clearstatcache();
                usleep(10000);
            }
        }
        $db->exec('INSERT INTO loop_probe DEFAULT VALUES');
        touch('step-'.++$this->steps);
        return false;
    }
}

$input = new ArrayInput([]);
$input->setInteractive(false);
exit((new ProbeLoop(new ConnectionFactory(), 'probe:loop'))->run($input, new ConsoleOutput()));
