<?php

namespace App\Account;

/**
 * Доставка писем подтверждения адреса и восстановления доступа (шаг фонового процесса
 * eventhub:account-mail). Создаётся на соединение процесса; адрес SMTP и сайта передаёт команда
 * из AccountConfig, тест может передать свои.
 */
final class VerificationDelivery
{
    private AccountOrigin $origins;

    public function __construct(
        private \PDO $db,
        private string $smtp,
        private string $origin,
        private AccountConfig $config = new AccountConfig(),
    ) {
        $this->origins = new AccountOrigin($config);
        self::assertOrigin($this->origins, $origin);
    }

    /**
     * Ссылка подтверждения строится только от допустимого публичного адреса сайта.
     */
    public static function assertOrigin(AccountOrigin $origins, string $origin): void
    {
        if (!$origins->permits($origin)) {
            throw new \InvalidArgumentException('Недопустимый публичный адрес сайта для ссылки подтверждения.');
        }
    }

    public function deliverNext(): bool
    {
        $web = $this->config->recoveryWebOrigin();
        $this->db->beginTransaction();
        try {
            $queues = "WITH confirmation AS (SELECT id,email,pending_token,verification_lang AS lang,verification_return_path AS return_path,
                    available_at,'confirm' AS kind FROM accounts
                WHERE pending_token IS NOT NULL AND expires_at > now() AND available_at <= now()
                ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)";
            $jobs = 'SELECT * FROM confirmation';
            if ($this->origins->permits($web)) {
                $queues .= ", recovery AS (SELECT a.id,a.email,r.pending_token,r.lang,r.return_path,r.available_at,'reset' AS kind
                    FROM account_recovery r JOIN accounts a ON a.id=r.account_id
                    WHERE a.verified_at IS NOT NULL AND r.pending_token IS NOT NULL AND r.expires_at > now() AND r.available_at <= now()
                    ORDER BY r.available_at,r.account_id LIMIT 1 FOR UPDATE OF r SKIP LOCKED)";
                $jobs .= ' UNION ALL SELECT * FROM recovery';
            }
            $job = $this->db->query("$queues $jobs ORDER BY available_at,id,kind LIMIT 1")->fetch(\PDO::FETCH_ASSOC);
            if (!$job) {
                $this->db->commit();
                return false;
            }
            $reset = $job['kind'] === 'reset';
            $this->db->prepare($reset ? "UPDATE account_recovery SET available_at=now()+interval '1 minute' WHERE account_id=?"
                : "UPDATE accounts SET available_at=now()+interval '1 minute' WHERE id=?")->execute([$job['id']]);
            $this->db->commit();
        } catch (\Throwable $error) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $error;
        }
        $subject = $reset ? ($job['lang'] === 'en' ? 'Reset your password' : 'Восстановление пароля') : ($job['lang'] === 'en' ? 'Verify your email' : 'Подтвердите email');
        $context = http_build_query(['lang' => $job['lang'],'returnTo' => $job['return_path']]);
        $link = $reset ? $web.'/recover?'.http_build_query(['step' => 'reset','lang' => $job['lang'],'returnTo' => $job['return_path']]).'#token='.$job['pending_token']
            : $this->origin.'/confirm-email'.($context === '' ? '' : '?'.$context).'#'.$job['pending_token'];
        $sender = $this->config->mailFrom();
        $message = implode("\r\n", ["From: EventHub <$sender>", 'To: <'.$job['email'].'>',
            'Subject: =?UTF-8?B?'.base64_encode($subject).'?=', 'Date: '.date(DATE_RFC2822),
            'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
            chunk_split(base64_encode("$subject:\n$link"), 76, "\r\n")]);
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
            $this->db->prepare($reset ? 'UPDATE account_recovery SET pending_token=NULL WHERE account_id=? AND pending_token=?'
                : 'UPDATE accounts SET pending_token=NULL,available_at=NULL WHERE id=? AND pending_token=?')
                ->execute([$job['id'], $job['pending_token']]);
        } else {
            error_log('Письмо для подтверждения email не отправлено; запланирован повтор.');
        }
        return true;
    }
}
