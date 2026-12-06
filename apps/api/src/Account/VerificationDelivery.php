<?php

namespace App\Account;

final class VerificationDelivery
{
    public function __construct(private \PDO $db, private string $smtp, private string $origin)
    {
        if (!AccountOrigin::allowed($origin)) {
            throw new \InvalidArgumentException('Недопустимый публичный адрес сайта для ссылки подтверждения.');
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
            RETURNING a.id,a.email,a.pending_token,a.verification_lang AS lang,a.verification_return_path AS return_path
            SQL)->fetch(\PDO::FETCH_ASSOC);
        $reset = false;
        if (!$job) {
            $web = (string)getenv('ACCOUNT_RECOVERY_WEB_ORIGIN');
            if (!AccountOrigin::allowed($web)) {
                return false;
            }
            $job = $this->db->query("WITH next AS (SELECT account_id FROM account_recovery WHERE pending_token IS NOT NULL
                AND expires_at>now() AND available_at<=now() ORDER BY available_at LIMIT 1 FOR UPDATE SKIP LOCKED)
                UPDATE account_recovery r SET available_at=now()+interval '1 minute' FROM next,accounts a
                WHERE r.account_id=next.account_id AND a.id=r.account_id AND a.verified_at IS NOT NULL
                RETURNING a.id,a.email,r.pending_token,r.lang,r.return_path")->fetch(\PDO::FETCH_ASSOC);
            if (!$job) {
                return false;
            }
            $reset = true;
        }
        $subject = $reset ? ($job['lang'] === 'en' ? 'Reset your password' : 'Восстановление пароля') : ($job['lang'] === 'en' ? 'Verify your email' : 'Подтвердите email');
        $context = http_build_query(['lang' => $job['lang'],'returnTo' => $job['return_path']]);
        $link = $reset ? $web.'/recover?'.http_build_query(['step' => 'reset','lang' => $job['lang'],'returnTo' => $job['return_path']]).'#token='.$job['pending_token']
            : $this->origin.'/confirm-email'.($context === '' ? '' : '?'.$context).'#'.$job['pending_token'];
        $sender = getenv('MAIL_FROM') ?: 'eventhub@eventhub.invalid';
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
