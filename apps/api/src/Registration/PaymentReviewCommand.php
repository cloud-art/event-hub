<?php

namespace App\Registration;

use App\Infrastructure\Console\Stderr;
use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputArgument;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Ручная сверка (bin/payment-review.php list|notify, OPS-004, docs/delivery/payment-review.md).
 *
 * Перенесено из скрипта без изменения SQL, текстов, кодов выхода и порядка проверок (refactor-api-payments-module):
 * неверные аргументы — подсказка и код 2 до подключения к БД; notify без PAYMENT_REVIEW_EMAIL — код 0;
 * list — JSON случаев в stdout; notify — письмо сопровождению на каждую новую причину, квитанция в каталоге
 * PAYMENT_REVIEW_STATE_DIR под блокировкой каталога (занят — код 0); любая другая ошибка — одна строка и код 1.
 */
#[AsCommand('eventhub:payment-review', 'Случаи ручной сверки платежей и возвратов: list или notify')]
final class PaymentReviewCommand extends Command
{
    public function __construct(private ConnectionFactory $connections, private RegistrationMail $mail)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addArgument('arguments', InputArgument::IS_ARRAY, 'list|notify');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $argv = ['payment-review.php', ...array_values((array) $input->getArgument('arguments'))];
        $stderr = Stderr::of($output);
        if (count($argv) !== 2 || !in_array($argv[1], ['list', 'notify'], true)) {
            $stderr->writeln('Использование: php bin/payment-review.php list|notify', OutputInterface::OUTPUT_RAW);
            return 2;
        }

        $recipient = trim((string)getenv('PAYMENT_REVIEW_EMAIL'));
        if ($argv[1] === 'notify' && $recipient === '') {
            return 0;
        }

        try {
            $dir = rtrim(getenv('PAYMENT_REVIEW_STATE_DIR') ?: '/var/lib/eventhub/payment-review', '/');
            $pending = $dir.'/.pending';
            if ($argv[1] === 'notify') {
                umask(0077);
                if ($dir === '' || $dir[0] !== '/') {
                    throw new \RuntimeException();
                }
                if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
                    throw new \RuntimeException();
                }
                if (realpath($dir) !== $dir) {
                    throw new \RuntimeException();
                }
                // На общем томе Linux блокируем сам каталог, не удаляем и не заменяем объект блокировки.
                $lock = @fopen($dir, 'rb');
                if (!$lock) {
                    throw new \RuntimeException();
                }
                if (!flock($lock, LOCK_EX | LOCK_NB, $busy)) {
                    if ($busy) {
                        return 0;
                    }
                    throw new \RuntimeException();
                }
                // Новый именованный том может быть открыт на чтение. Не меняем права постороннего непустого каталога.
                if ((fileperms($dir) & 0777) !== 0700 && (scandir($dir) !== ['.', '..'] || !@chmod($dir, 0700))) {
                    throw new \RuntimeException();
                }
                // Проверяем создание файла до SMTP, в том числе на томе только для чтения.
                if (file_exists($pending) && !@unlink($pending)) {
                    throw new \RuntimeException();
                }
                $probe = @fopen($pending, 'xb');
                if (!$probe || !fclose($probe) || !@unlink($pending)) {
                    throw new \RuntimeException();
                }
            }
            $db = $this->connections->connection();
            $cases = $db->query(<<<'SQL'
            SELECT 'payment' AS kind, p.hold_id AS operation, 'missing_payment_id' AS code,
                CASE WHEN h.withdrawal_requested_at IS NOT NULL
                    THEN 'Запрошен отзыв брони, идентификатор платежа неизвестен. Автоматическая сверка невозможна.'
                    ELSE 'Срок брони истёк, идентификатор платежа неизвестен. Автоматическая сверка невозможна.'
                END AS reason
            FROM paid_payment_attempts p JOIN paid_hold_requests h USING (hold_id)
            WHERE p.gateway_payment_id IS NULL AND p.captured_at IS NULL AND p.nonpayment_confirmed_at IS NULL
                AND p.request_body IS NOT NULL AND (p.send_state IS NULL OR p.send_state='authorized')
                AND (h.withdrawal_requested_at IS NOT NULL OR h.expires_at <= now())
            UNION ALL
            SELECT 'payment', p.hold_id, 'withdrawal_time_conflict',
                'Время оплаты совпало со временем отказа. Требуется ручной разбор.'
            FROM paid_payment_attempts p
            WHERE p.reconcile_outcome='withdrawal_time_conflict' OR (
                p.captured_at IS NULL AND p.nonpayment_confirmed_at IS NULL
                AND p.hold_id::text IN (SELECT n.payload #>> '{object,metadata,order_id}'
                    FROM gateway_notifications n WHERE n.outcome='withdrawal_time_conflict'))
            UNION ALL
            SELECT 'refund', operation_key, 'refund_review', 'Возврат не подтверждён и помечен для ручной проверки. Автоматический повтор остановлен.'
            FROM payment_refunds WHERE review_required AND refund_id IS NULL
            ORDER BY kind, operation, code
            SQL)->fetchAll(\PDO::FETCH_ASSOC);
            foreach ($cases as $i => $case) {
                $cases[$i]['operation'] = hash('sha256', $case['operation']);
            }

            if ($argv[1] === 'list') {
                $output->writeln(json_encode($cases, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), OutputInterface::OUTPUT_RAW);
                return 0;
            }

            $smtp = getenv('SMTP_URL') ?: 'smtp://smtp:1025';
            if (!filter_var($recipient, FILTER_VALIDATE_EMAIL)
                || !filter_var(getenv('MAIL_FROM') ?: 'eventhub@eventhub.invalid', FILTER_VALIDATE_EMAIL)
                || !in_array(parse_url($smtp, PHP_URL_SCHEME), ['smtp', 'smtps'], true)) {
                $stderr->writeln('Некорректные настройки почты сопровождения.', OutputInterface::OUTPUT_RAW);
                return 1;
            }

            foreach ($cases as ['kind' => $kind, 'operation' => $operation, 'reason' => $reason, 'code' => $code]) {
                // Сохраняем ключи уже доставленных оповещений для двух прежних причин.
                $key = $code === 'withdrawal_time_conflict' ? "$kind-$operation-$code" : "$kind-$operation";
                $receipt = "$dir/$key";
                if (is_link($receipt)) {
                    throw new \RuntimeException();
                }
                if (is_file($receipt)) {
                    continue;
                }
                if (file_exists($receipt)) {
                    throw new \RuntimeException();
                }
                $file = @fopen($pending, 'xb');
                if (!$file || !fclose($file)) {
                    throw new \RuntimeException();
                }
                $error = $this->mail->deliver(
                    $smtp,
                    $recipient,
                    'Требуется ручная сверка',
                    "kind: $kind\noperation: $operation\nreason: $reason",
                    "review-$key"
                );
                if ($error !== null) {
                    @unlink($pending);
                    $stderr->writeln("Не удалось отправить уведомление сопровождению: $error", OutputInterface::OUTPUT_RAW);
                    return 1;
                }
                if (!@rename($pending, $receipt)) {
                    throw new \RuntimeException();
                }
            }
        } catch (\Throwable) {
            $stderr->writeln('Не удалось выполнить команду ручной сверки.', OutputInterface::OUTPUT_RAW);
            return 1;
        }
        return 0;
    }
}
