<?php

namespace App\Account;

use App\Infrastructure\Database\ConnectionFactory;
use App\Infrastructure\Worker\LoopCommand;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Фоновый процесс писем подтверждения адреса и восстановления доступа (bin/account-mail.php).
 *
 * Шаг — одна попытка доставки VerificationDelivery::deliverNext(); пустая очередь — пауза 1 с.
 * Недопустимый ACCOUNT_WEB_ORIGIN останавливает процесс до первого шага, как и до переноса.
 */
#[AsCommand('eventhub:account-mail', 'Доставка писем подтверждения адреса и восстановления доступа')]
final class AccountMailCommand extends LoopCommand
{
    private ?VerificationDelivery $delivery = null;
    private ?\PDO $deliveryDb = null;

    public function __construct(ConnectionFactory $connections, private AccountConfig $config, private AccountOrigin $origins)
    {
        parent::__construct($connections);
    }

    protected function initialize(InputInterface $input, OutputInterface $output): void
    {
        VerificationDelivery::assertOrigin($this->origins, $this->config->webOrigin());
    }

    protected function step(\PDO $db, OutputInterface $output): bool
    {
        // После потери соединения LoopCommand передаёт новое: доставка создаётся заново на нём.
        if ($this->delivery === null || $this->deliveryDb !== $db) {
            $this->delivery = new VerificationDelivery($db, $this->config->smtpUrl(), $this->config->webOrigin(), $this->config);
            $this->deliveryDb = $db;
        }
        return $this->delivery->deliverNext();
    }
}
