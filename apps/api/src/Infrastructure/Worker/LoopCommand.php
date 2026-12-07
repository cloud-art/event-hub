<?php

namespace App\Infrastructure\Worker;

use App\Infrastructure\Console\Stderr;
use App\Infrastructure\Database\ConnectionFactory;
use App\Infrastructure\Database\ConnectionUnavailable;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Базовый фоновый процесс: бесконечный цикл «граница поколения → шаг → пауза».
 *
 * - workerBoundary() из bin/worker-boundary.php вызывается перед каждым шагом и во время ожидания:
 *   в APP_ENV=prod выпуск останавливает процесс старого поколения только между шагами (код 73).
 * - step() получает соединение и возвращает false, если очередь пуста; тогда следует пауза idleSeconds().
 * - Если БД недоступна (нет подключения или оно потеряно во время шага), процесс не завершается,
 *   а пишет одну строку причины в stderr и повторяет подключение с нарастающей паузой
 *   от FIRST_RETRY до MAX_RETRY секунд. После восстановления цикл продолжается с новым соединением.
 * - SIGTERM: обработчик сигналов не устанавливается (в образе нет pcntl), процесс завершается
 *   действием сигнала по умолчанию, как прежние bin/*.php.
 */
abstract class LoopCommand extends Command
{
    protected const FIRST_RETRY = 1;
    protected const MAX_RETRY = 30;

    public function __construct(private ConnectionFactory $connections, ?string $name = null)
    {
        parent::__construct($name);
    }

    /**
     * Один шаг обработчика. Возвращает false, если работы не было.
     */
    abstract protected function step(\PDO $db, OutputInterface $output): bool;

    protected function idleSeconds(): int
    {
        return 1;
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        require_once dirname(__DIR__, 3).'/bin/worker-boundary.php';
        $retry = 0;
        for (;;) {
            workerBoundary();
            $db = null;
            try {
                $db = $this->connections->connection();
                $busy = $this->step($db, $output);
            } catch (ConnectionUnavailable $error) {
                $retry = $this->waitForDatabase($retry, $error->getMessage(), $output);
                continue;
            } catch (\PDOException $error) {
                if ($db !== null && self::alive($db)) {
                    throw $error;
                }
                $this->connections->reset();
                $retry = $this->waitForDatabase($retry, 'Соединение с БД потеряно (SQLSTATE '.ConnectionFactory::sqlState($error).').', $output);
                continue;
            }
            $retry = 0;
            if (!$busy) {
                self::pause($this->idleSeconds());
            }
        }
    }

    /**
     * Пауза перед следующей попыткой; первая попытка серии пишет причину одной строкой.
     */
    private function waitForDatabase(int $retry, string $reason, OutputInterface $output): int
    {
        $seconds = $retry === 0 ? static::FIRST_RETRY : min($retry * 2, static::MAX_RETRY);
        if ($retry === 0) {
            Stderr::of($output)->writeln(sprintf(
                '%s Ожидание БД: повтор с нарастающей паузой от %d до %d с.',
                $reason,
                static::FIRST_RETRY,
                static::MAX_RETRY,
            ), OutputInterface::OUTPUT_RAW);
        }
        self::pause($seconds);
        return $seconds;
    }

    /**
     * Ожидание по секунде: граница поколения проверяется и во время долгой паузы.
     */
    private static function pause(int $seconds): void
    {
        for ($left = $seconds; $left > 0; $left--) {
            sleep(1);
            workerBoundary();
        }
    }

    /**
     * Ошибка шага вызвана SQL, а не потерей соединения: сервер отвечает.
     * Прерванная транзакция (25P02) тоже означает, что сервер на связи.
     */
    private static function alive(\PDO $db): bool
    {
        try {
            $db->query('SELECT 1');
            return true;
        } catch (\PDOException $probe) {
            return $probe->getCode() === '25P02';
        }
    }
}
