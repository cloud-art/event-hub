<?php

namespace App\Registration;

final class ConfirmationDelivery
{
    public function __construct(private \PDO $db, private string $smtp) {}

    public function deliverNext(): bool
    {
        // Фиксируем попытку до вызова SMTP. После остановки процесса задание снова доступно через минуту.
        $job = $this->db->query(<<<'SQL'
            WITH next AS (
                SELECT registration_id FROM registration_confirmations
                WHERE sent_at IS NULL AND available_at <= statement_timestamp()
                ORDER BY available_at, registration_id LIMIT 1 FOR UPDATE SKIP LOCKED
            ), claimed AS (
                UPDATE registration_confirmations c SET attempts = attempts + 1,
                    available_at = statement_timestamp() + interval '1 minute'
                FROM next WHERE c.registration_id = next.registration_id
                RETURNING c.registration_id, c.attempts
            )
            SELECT r.id, r.email, e.content->>'title' AS title, e.stream_url, claimed.attempts
            FROM claimed JOIN registrations r ON r.id = claimed.registration_id
            JOIN registration_groups g ON g.id = r.group_id JOIN events e ON e.id = g.event_id
            SQL)->fetch(\PDO::FETCH_ASSOC);
        if (!$job) return false;

        $sender = 'eventhub@eventhub.invalid';
        $subject = base64_encode('Запись подтверждена');
        $text = 'Вы записаны на мероприятие «'.$job['title'].'».';
        if ($job['stream_url'] !== null) $text .= "\nСсылка на трансляцию: ".$job['stream_url'];
        $message = implode("\r\n", [
            "From: EventHub <$sender>", 'To: <'.$job['email'].'>', "Subject: =?UTF-8?B?$subject?=",
            'Message-ID: <registration-'.$job['id'].'@eventhub.invalid>', 'Date: '.date(DATE_RFC2822),
            'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64',
            '', chunk_split(base64_encode($text), 76, "\r\n"),
        ]);
        $body = fopen('php://temp', 'w+b');
        fwrite($body, $message);
        rewind($body);
        $curl = curl_init($this->smtp);
        curl_setopt_array($curl, [
            CURLOPT_PROTOCOLS => CURLPROTO_SMTP, CURLOPT_MAIL_FROM => "<$sender>",
            CURLOPT_MAIL_RCPT => ['<'.$job['email'].'>'], CURLOPT_UPLOAD => true, CURLOPT_INFILE => $body,
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 45, CURLOPT_CONNECTTIMEOUT => 40,
            CURLOPT_PROXY => '',
        ]);
        $ok = curl_exec($curl) !== false;
        $error = $ok ? null : 'curl:'.curl_errno($curl).'; smtp:'.curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        fclose($body);
        $sql = $ok ? 'sent_at = statement_timestamp(), last_error = NULL'
            : "available_at = statement_timestamp() + interval '15 seconds', last_error = ?";
        $args = $ok ? [] : [$error];
        $this->db->prepare("UPDATE registration_confirmations SET $sql WHERE registration_id = ? AND attempts = ? AND sent_at IS NULL")
            ->execute([...$args, $job['id'], $job['attempts']]);
        if (!$ok) fprintf(STDERR, "Не удалось отправить подтверждение: %s.\n", $error);
        return true;
    }
}
