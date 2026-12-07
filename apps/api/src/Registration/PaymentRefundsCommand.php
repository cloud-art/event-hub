<?php

namespace App\Registration;

use App\Infrastructure\Database\ConnectionFactory;
use App\Infrastructure\Worker\LoopCommand;
use GuzzleHttp\ClientInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Фоновый процесс возвратов и писем «Оплата возвращена» (bin/payment-refunds.php).
 *
 * Без GATEWAY_SECRET процесс не стартует (как раньше, до подключения к БД); SMTP_URL читается при запуске
 * (по умолчанию smtp://smtp:1025). Шаг повторяет прежний цикл: отправка возврата, граница поколения,
 * отправка письма; пауза 1 с, только если не было ни возврата, ни письма.
 */
#[AsCommand('eventhub:payment-refunds', 'Отправка возвратов в шлюз и писем о возврате')]
final class PaymentRefundsCommand extends LoopCommand
{
    private ?PaymentRefunds $worker = null;
    private ?\PDO $workerDb = null;
    private string $smtp = '';

    public function __construct(
        ConnectionFactory $connections,
        private ClientInterface $gateway,
        private GatewayConfig $config,
        private RegistrationMail $mail,
    ) {
        parent::__construct($connections);
    }

    protected function initialize(InputInterface $input, OutputInterface $output): void
    {
        if (!$this->config->secret()) {
            throw new \RuntimeException('Не задан GATEWAY_SECRET.');
        }
        $this->smtp = getenv('SMTP_URL') ?: 'smtp://smtp:1025';
    }

    protected function step(\PDO $db, OutputInterface $output): bool
    {
        if ($this->worker === null || $this->workerDb !== $db) {
            $this->worker = new PaymentRefunds($db, $this->gateway, $this->mail);
            $this->workerDb = $db;
        }
        $processed = $this->worker->processNext();
        // Как в прежнем цикле: выпуск может остановить процесс между возвратом и письмом.
        workerBoundary();
        $delivered = $this->worker->deliverNext($this->smtp);
        return $delivered || $processed;
    }
}
