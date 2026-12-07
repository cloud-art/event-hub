<?php

namespace App\Registration;

use App\Infrastructure\Console\Stderr;
use App\Infrastructure\Database\ConnectionFactory;
use GuzzleHttp\ClientInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputArgument;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Обследование исторических платежей (bin/historical-payment-review.php report | apply подтверждённый-список.json).
 *
 * Перенесено из скрипта без изменения проверок, текстов и кодов выхода (refactor-api-payments-module):
 * неверные аргументы, список или отсутствие адреса и секрета шлюза — сообщение и код 2 до подключения к БД;
 * apply с пропущенными операциями — код 3; любая другая ошибка — одна строка и код 1.
 * HistoricalPaymentReview создаётся на соединении команды после SET TIME ZONE 'UTC'.
 */
#[AsCommand('eventhub:historical-payment-review', 'Отчёт и исправление исторических платежей по подтверждённому списку')]
final class HistoricalPaymentReviewCommand extends Command
{
    public function __construct(
        private ConnectionFactory $connections,
        private ClientInterface $gateway,
        private GatewayConfig $config,
    ) {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addArgument('arguments', InputArgument::IS_ARRAY, 'report | apply подтверждённый-список.json');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        try {
            $args = array_values((array) $input->getArgument('arguments'));
            $report = $args === ['report'];
            if (!$report && (count($args) !== 2 || $args[0] !== 'apply')) {
                throw new \InvalidArgumentException('Использование: report или apply подтверждённый-список.json');
            }
            if (!$report) {
                $raw = file_get_contents($args[1], length: 65537);
                $items = $raw !== false && strlen($raw) <= 65536 ? json_decode($raw, true, flags: JSON_THROW_ON_ERROR) : null;
                if (!is_array($items) || !array_is_list($items) || !$items || count($items) > 50) {
                    throw new \InvalidArgumentException('Нужен список от 1 до 50 операций.');
                }
                foreach ($items as $item) {
                    if (!is_array($item) || count($item) !== 3
                        || !in_array($item['kind'] ?? null, ['attempt','notification','cancellation'], true)
                        || PaymentUuid::canonical($item['id'] ?? null) === null
                        || !is_string($item['proof'] ?? null) || !preg_match('/^[0-9a-f]{64}$/D', $item['proof'])) {
                        throw new \InvalidArgumentException('Каждая операция должна содержать kind, id и proof из отчёта.');
                    }
                }
            }
            if (!$this->config->secret() || !$this->config->url()) {
                throw new \InvalidArgumentException('Нужны адрес и секрет выбранного шлюза.');
            }
            $db = $this->connections->connection();
            $db->exec("SET TIME ZONE 'UTC'");
            // Клиент шлюза — сервис контейнера: base_uri GATEWAY_URL (проверен выше) и Basic-аутентификация магазина, как раньше.
            $review = new HistoricalPaymentReview($db, $this->gateway);
            $print = static fn (array $row) => $output->writeln(json_encode($row, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), OutputInterface::OUTPUT_RAW);
            if ($report) {
                foreach ($review->candidates() as [$kind,$id]) {
                    $print($review->inspect($kind, $id));
                }
            } else {
                $skipped = false;
                foreach ($items as $item) {
                    $row = $review->inspect($item['kind'], $item['id'], $item['proof']);
                    $print($row);
                    $skipped = $skipped || !in_array($row['result'], ['reserved','already_applied'], true);
                }
                return $skipped ? 3 : 0;
            }
        } catch (\InvalidArgumentException $e) {
            Stderr::of($output)->writeln($e->getMessage(), OutputInterface::OUTPUT_RAW);
            return 2;
        } catch (\Throwable) {
            Stderr::of($output)->writeln('Команда остановлена. Завершённые операции сохранены; продолжайте с тем же списком.', OutputInterface::OUTPUT_RAW);
            return 1;
        }
        return 0;
    }
}
