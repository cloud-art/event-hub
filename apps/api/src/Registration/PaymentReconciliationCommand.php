<?php

namespace App\Registration;

use App\Infrastructure\Database\ConnectionFactory;
use App\Infrastructure\Worker\LoopCommand;
use GuzzleHttp\ClientInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Фоновый процесс сверки неизвестных результатов платежей (bin/payment-reconciliation.php).
 *
 * Без GATEWAY_SECRET процесс не стартует (необработанное исключение «Не задан GATEWAY_SECRET.», как раньше) —
 * проверка выполняется до подключения к БД. Шаг — PaymentReconciliation::processNext(); пустая очередь — пауза 1 с.
 */
#[AsCommand('eventhub:payment-reconciliation', 'Сверка неизвестных результатов платежей со шлюзом')]
final class PaymentReconciliationCommand extends LoopCommand
{
    private ?PaymentReconciliation $worker = null;
    private ?\PDO $workerDb = null;

    public function __construct(ConnectionFactory $connections, private ClientInterface $gateway, private GatewayConfig $config)
    {
        parent::__construct($connections);
    }

    protected function initialize(InputInterface $input, OutputInterface $output): void
    {
        if (!$this->config->secret()) {
            throw new \RuntimeException('Не задан GATEWAY_SECRET.');
        }
    }

    protected function step(\PDO $db, OutputInterface $output): bool
    {
        if ($this->worker === null || $this->workerDb !== $db) {
            $this->worker = new PaymentReconciliation($db, $this->gateway);
            $this->workerDb = $db;
        }
        return $this->worker->processNext();
    }
}
