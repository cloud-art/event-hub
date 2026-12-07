<?php

namespace App\Registration;

use App\Account\AccountOrigin;
use App\Infrastructure\Database\ConnectionFactory;
use App\Infrastructure\Worker\LoopCommand;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Фоновый процесс писем записи (bin/confirmations.php): подтверждения, отмены и изменения мероприятия.
 *
 * Шаг — одна попытка доставки ConfirmationDelivery::deliverNext(); пустая очередь — пауза 1 с.
 * SMTP_URL читается при создании доставки, как прежний скрипт при запуске (по умолчанию smtp://smtp:1025).
 */
#[AsCommand('eventhub:confirmations', 'Доставка писем подтверждения, отмены записи и изменения мероприятия')]
final class ConfirmationsCommand extends LoopCommand
{
    private ?ConfirmationDelivery $delivery = null;
    private ?\PDO $deliveryDb = null;

    public function __construct(ConnectionFactory $connections, private AccountOrigin $origins, private RegistrationMail $mail)
    {
        parent::__construct($connections);
    }

    protected function step(\PDO $db, OutputInterface $output): bool
    {
        // После потери соединения LoopCommand передаёт новое: доставка создаётся заново на нём.
        if ($this->delivery === null || $this->deliveryDb !== $db) {
            $this->delivery = new ConfirmationDelivery($db, getenv('SMTP_URL') ?: 'smtp://smtp:1025', $this->origins, $this->mail);
            $this->deliveryDb = $db;
        }
        return $this->delivery->deliverNext();
    }
}
