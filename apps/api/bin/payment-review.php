<?php

use App\Registration\RegistrationMail;

if (!isset($argv) || count($argv) !== 2 || !in_array($argv[1], ['list', 'notify'], true)) {
    fwrite(STDERR, "Использование: php bin/payment-review.php list|notify\n");
    exit(2);
}

$recipient = trim((string)getenv('PAYMENT_REVIEW_EMAIL'));
if ($argv[1] === 'notify' && $recipient === '') {
    exit(0);
}

try {
    $dir = rtrim(getenv('PAYMENT_REVIEW_STATE_DIR') ?: '/var/lib/eventhub/payment-review', '/');
    $pending = $dir.'/.pending';
    if ($argv[1] === 'notify') {
        umask(0077);
        if ($dir === '' || $dir[0] !== '/') {
            throw new RuntimeException();
        }
        if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new RuntimeException();
        }
        if (realpath($dir) !== $dir) {
            throw new RuntimeException();
        }
        // На общем томе Linux блокируем сам каталог, не удаляем и не заменяем объект блокировки.
        $lock = @fopen($dir, 'rb');
        if (!$lock) {
            throw new RuntimeException();
        }
        if (!flock($lock, LOCK_EX | LOCK_NB, $busy)) {
            if ($busy) {
                exit(0);
            }
            throw new RuntimeException();
        }
        // Новый именованный том может быть открыт на чтение. Не меняем права постороннего непустого каталога.
        if ((fileperms($dir) & 0777) !== 0700 && (scandir($dir) !== ['.', '..'] || !@chmod($dir, 0700))) {
            throw new RuntimeException();
        }
        // Проверяем создание файла до SMTP, в том числе на томе только для чтения.
        if (file_exists($pending) && !@unlink($pending)) {
            throw new RuntimeException();
        }
        $probe = @fopen($pending, 'xb');
        if (!$probe || !fclose($probe) || !@unlink($pending)) {
            throw new RuntimeException();
        }
    }
    require dirname(__DIR__).'/vendor/autoload.php';
    $db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
    $cases = $db->query(<<<'SQL'
        SELECT 'payment' AS kind, p.hold_id AS operation,
            CASE WHEN h.withdrawal_requested_at IS NOT NULL
                THEN 'Запрошен отзыв брони, идентификатор платежа неизвестен. Автоматическая сверка невозможна.'
                ELSE 'Срок брони истёк, идентификатор платежа неизвестен. Автоматическая сверка невозможна.'
            END AS reason
        FROM paid_payment_attempts p JOIN paid_hold_requests h USING (hold_id)
        WHERE p.gateway_payment_id IS NULL AND p.captured_at IS NULL AND p.nonpayment_confirmed_at IS NULL
            AND p.request_body IS NOT NULL
            AND (h.withdrawal_requested_at IS NOT NULL OR h.expires_at <= now())
        UNION ALL
        SELECT 'refund', operation_key, 'Возврат не подтверждён и помечен для ручной проверки. Автоматический повтор остановлен.'
        FROM payment_refunds WHERE review_required AND refund_id IS NULL
        ORDER BY kind, operation
        SQL)->fetchAll(PDO::FETCH_ASSOC);
    foreach ($cases as $i => $case) {
        $cases[$i]['operation'] = hash('sha256', $case['operation']);
    }

    if ($argv[1] === 'list') {
        echo json_encode($cases, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), "\n";
        exit(0);
    }

    $smtp = getenv('SMTP_URL') ?: 'smtp://smtp:1025';
    if (!filter_var($recipient, FILTER_VALIDATE_EMAIL)
        || !filter_var(getenv('MAIL_FROM') ?: 'eventhub@eventhub.invalid', FILTER_VALIDATE_EMAIL)
        || !in_array(parse_url($smtp, PHP_URL_SCHEME), ['smtp', 'smtps'], true)) {
        fwrite(STDERR, "Некорректные настройки почты сопровождения.\n");
        exit(1);
    }

    foreach ($cases as ['kind' => $kind, 'operation' => $operation, 'reason' => $reason]) {
        $receipt = "$dir/$kind-$operation";
        if (is_link($receipt)) {
            throw new RuntimeException();
        }
        if (is_file($receipt)) {
            continue;
        }
        if (file_exists($receipt)) {
            throw new RuntimeException();
        }
        $file = @fopen($pending, 'xb');
        if (!$file || !fclose($file)) {
            throw new RuntimeException();
        }
        $error = RegistrationMail::send(
            $smtp,
            $recipient,
            'Требуется ручная сверка',
            "kind: $kind\noperation: $operation\nreason: $reason",
            "review-$kind-$operation"
        );
        if ($error !== null) {
            @unlink($pending);
            fwrite(STDERR, "Не удалось отправить уведомление сопровождению: $error\n");
            exit(1);
        }
        if (!@rename($pending, $receipt)) {
            throw new RuntimeException();
        }
    }
} catch (Throwable) {
    fwrite(STDERR, "Не удалось выполнить команду ручной сверки.\n");
    exit(1);
}
