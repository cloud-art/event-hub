<?php

namespace App\Infrastructure\Console;

use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Однократное применение миграций с журналом applied_migrations. Прежний bin/prod-migrate.php.
 *
 * Ошибки SQL не перехватываются: проверка выпуска (infra/prod/release_preflight.py) подключает
 * bin/prod-migrate.php и ожидает исходный PDOException с SQLSTATE 55P03 при долгой блокировке.
 */
#[AsCommand('eventhub:prod-migrate', 'Применить новые миграции под рекомендательной блокировкой и записать их в журнал')]
final class ProdMigrateCommand extends Command
{
    public function __construct(
        private ConnectionFactory $connections,
        #[Autowire('%kernel.project_dir%')] private string $projectDir,
    ) {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $db = $this->connections->connection();
        $db->beginTransaction();
        $db->query("SELECT pg_advisory_xact_lock(hashtextextended('eventhub.migrations', 0))");
        $db->exec('CREATE TABLE IF NOT EXISTS applied_migrations (name text PRIMARY KEY, digest text NOT NULL)');
        $applied = $db->query('SELECT name,digest FROM applied_migrations')->fetchAll(\PDO::FETCH_KEY_PAIR);
        $save = $db->prepare('INSERT INTO applied_migrations VALUES (?,?)');
        foreach (glob($this->projectDir.'/migrations/*.sql') as $path) {
            $name = basename($path);
            $sql = file_get_contents($path);
            $digest = hash('sha256', $sql);
            if (isset($applied[$name])) {
                if ($applied[$name] !== $digest) {
                    throw new \RuntimeException("Изменилась применённая миграция $name");
                }
                continue;
            }
            $db->exec($sql);
            $save->execute([$name, $digest]);
        }
        $db->commit();
        return 0;
    }
}
