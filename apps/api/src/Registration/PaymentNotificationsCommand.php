<?php

namespace App\Registration;

use App\Infrastructure\Worker\LoopCommand;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Фоновый процесс обработки сохранённых уведомлений шлюза (bin/payment-notifications.php).
 *
 * Шаг — PaymentNotifications::processNext() (одно уведомление в своей транзакции); пустая очередь — пауза 1 с,
 * как у прежнего цикла. Сервис создаётся на соединении шага: после потери соединения LoopCommand передаёт новое.
 */
#[AsCommand('eventhub:payment-notifications', 'Обработка уведомлений платёжного шлюза')]
final class PaymentNotificationsCommand extends LoopCommand
{
    private ?PaymentNotifications $worker = null;
    private ?\PDO $workerDb = null;

    protected function step(\PDO $db, OutputInterface $output): bool
    {
        if ($this->worker === null || $this->workerDb !== $db) {
            $this->worker = new PaymentNotifications($db);
            $this->workerDb = $db;
        }
        return $this->worker->processNext();
    }
}
