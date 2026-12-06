<?php

namespace App\Registration;

final class RegistrationRateLimit
{
    public function __construct(private \PDO $db)
    {
    }

    /** Возвращает 0 при допуске или число секунд до следующей попытки. */
    public function consume(string $accountId): int
    {
        $this->db->beginTransaction();
        try {
            // Берём время после захвата блокировки. Места и письма в эту транзакцию не входят.
            $this->db->prepare('SELECT id FROM accounts WHERE id=? FOR UPDATE')->execute([$accountId]);
            $now = $this->db->query('SELECT clock_timestamp()')->fetchColumn();
            $this->db->prepare("DELETE FROM registration_attempts
                WHERE account_id=? AND attempted_at <= ?::timestamptz - interval '60 seconds'")->execute([$accountId, $now]);
            $query = $this->db->prepare("SELECT CASE WHEN count(*) >= 5 THEN
                ceil(extract(epoch FROM min(attempted_at) + interval '60 seconds' - ?::timestamptz))::integer
                ELSE 0 END FROM registration_attempts WHERE account_id=?");
            $query->execute([$now, $accountId]);
            $wait = (int) $query->fetchColumn();
            if ($wait === 0) {
                $this->db->prepare('INSERT INTO registration_attempts(account_id,attempted_at) VALUES (?,?)')
                    ->execute([$accountId, $now]);
            }
            $this->db->commit();
            return $wait;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }
}
