<?php

namespace App\Account;

final class VerificationDelivery
{
    public function __construct(private \PDO $db, private string $smtp, private string $origin)
    {
        if (!AccountOrigin::allowed($origin)) {
            throw new \InvalidArgumentException('Недопустимый публичный адрес API для ссылки подтверждения.');
        }
    }

    public function deliverNext(): bool
    {
        $job = $this->db->query(<<<'SQL'
            WITH next AS (
                SELECT id FROM accounts WHERE pending_token IS NOT NULL AND expires_at > now() AND available_at <= now()
                ORDER BY available_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
            )
            UPDATE accounts a SET available_at=now()+interval '1 minute' FROM next WHERE a.id=next.id
            RETURNING a.id,a.email,a.pending_token
            SQL)->fetch(\PDO::FETCH_ASSOC);
        if (!$job) return false;
        $sender = getenv('MAIL_FROM') ?: 'eventhub@eventhub.invalid';
        $message = implode("\r\n", ["From: EventHub <$sender>", 'To: <'.$job['email'].'>',
            'Subject: =?UTF-8?B?'.base64_encode('Подтвердите email').'?=', 'Date: '.date(DATE_RFC2822),
            'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
            chunk_split(base64_encode("Подтвердите email:\n".$this->origin.'/confirm-email#'.$job['pending_token']), 76, "\r\n")]);
        $body = fopen('php://temp', 'w+b');
        fwrite($body, $message);
        rewind($body);
        $curl = curl_init($this->smtp);
        curl_setopt_array($curl, [CURLOPT_PROTOCOLS => CURLPROTO_SMTP | CURLPROTO_SMTPS, CURLOPT_MAIL_FROM => "<$sender>",
            CURLOPT_MAIL_RCPT => ['<'.$job['email'].'>'], CURLOPT_UPLOAD => true, CURLOPT_INFILE => $body,
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 45, CURLOPT_CONNECTTIMEOUT => 40, CURLOPT_PROXY => '']);
        $sent = curl_exec($curl) !== false;
        fclose($body);
        if ($sent) {
            $this->db->prepare('UPDATE accounts SET pending_token=NULL,available_at=NULL WHERE id=? AND pending_token=?')
                ->execute([$job['id'], $job['pending_token']]);
        } else {
            error_log('Письмо для подтверждения email не отправлено; запланирован повтор.');
        }
        return true;
    }
}
