<?php

namespace App\Registration;

/**
 * Отправка письма записи по SMTP (curl). Возвращает null при успехе или текст ошибки для повтора.
 *
 * Сервис: ConfirmationDelivery вызывает deliver(). Статический send() — переходный вызов для платёжных классов
 * (PaymentRefunds, bin/payment-review.php) до refactor-api-payments-module; поведение одинаковое.
 */
final class RegistrationMail
{
    /**
     * Переходный статический вызов для модуля платежей.
     */
    public static function send(string $smtp, string $recipient, string $subject, string $text, string $messageId): ?string
    {
        return (new self())->deliver($smtp, $recipient, $subject, $text, $messageId);
    }

    public function deliver(string $smtp, string $recipient, string $subject, string $text, string $messageId): ?string
    {
        $sender = getenv('MAIL_FROM') ?: 'eventhub@eventhub.invalid';
        $message = implode("\r\n", [
            "From: EventHub <$sender>", "To: <$recipient>", 'Subject: =?UTF-8?B?'.base64_encode($subject).'?=',
            "Message-ID: <$messageId@eventhub.invalid>", 'Date: '.date(DATE_RFC2822),
            'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64',
            '', chunk_split(base64_encode($text), 76, "\r\n"),
        ]);
        $body = fopen('php://temp', 'w+b');
        fwrite($body, $message);
        rewind($body);
        $curl = curl_init($smtp);
        curl_setopt_array($curl, [
            CURLOPT_PROTOCOLS => CURLPROTO_SMTP | CURLPROTO_SMTPS, CURLOPT_MAIL_FROM => "<$sender>",
            CURLOPT_MAIL_RCPT => ["<$recipient>"], CURLOPT_UPLOAD => true, CURLOPT_INFILE => $body,
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 45, CURLOPT_CONNECTTIMEOUT => 40,
            CURLOPT_PROXY => '',
        ]);
        $ok = curl_exec($curl) !== false;
        fclose($body);
        return $ok ? null : 'curl:'.curl_errno($curl).'; smtp:'.curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    }
}
