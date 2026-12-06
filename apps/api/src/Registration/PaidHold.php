<?php

namespace App\Registration;

use App\Seats\SeatInventory;

final class PaidHold
{
    public function __construct(private \PDO $db)
    {
    }

    /** Зафиксировать попытку ДО вызова шлюза. Повтор не означает разрешение создать новый платёж. */
    public function beginPayment(string $event, string $hold, ?string $returnUrl = null): bool
    {
        $this->db->beginTransaction();
        try {
            $this->lockEvent($event);
            $query = $this->db->prepare(<<<'SQL'
                INSERT INTO paid_payment_attempts(hold_id, send_state, request_body)
                SELECT h.hold_id, 'prepared', json_strip_nulls(json_build_object(
                    'amount', json_build_object('value', round(h.unit_price * jsonb_array_length(h.participants), 2)::text, 'currency', 'RUB'),
                    'metadata', json_build_object('order_id', h.hold_id),
                    'return_url', CAST(? AS text)
                ))::text FROM paid_hold_requests h WHERE h.event_id=? AND h.hold_id=?
                AND h.withdrawal_requested_at IS NULL
                AND h.unit_price = trunc(h.unit_price, 2) AND h.unit_price * jsonb_array_length(h.participants) < 1000000000
                AND h.expires_at > statement_timestamp() AND jsonb_array_length(h.participants) = (
                    SELECT count(*) FROM seat_allocations a WHERE a.event_id=h.event_id
                    AND a.allocation_key=h.hold_id::text AND a.expires_at=h.expires_at)
                ON CONFLICT (hold_id) DO NOTHING
                SQL);
            $query->execute([$returnUrl, $event, $hold]);
            $started = $query->rowCount() === 1;
            $this->db->commit();
            return $started;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    /** Одна граница для первого POST и повтора. После фиксации отсутствие ответа уже ничего не доказывает. */
    public function authorizeSend(string $event, string $hold): array
    {
        $this->db->beginTransaction();
        try {
            $this->lockEvent($event);
            $query = $this->db->prepare("SELECT p.*, h.withdrawal_requested_at, h.expires_at > clock_timestamp() AS active
                FROM paid_hold_requests h JOIN paid_payment_attempts p USING (hold_id)
                WHERE h.event_id=? AND h.hold_id=? FOR UPDATE OF h,p");
            $query->execute([$event,$hold]);
            $row = $query->fetch();
            if (!$row || $row['withdrawal_requested_at'] !== null || $row['nonpayment_confirmed_at'] !== null || $row['send_state'] === 'revoked') {
                throw new \DomainException('payment_unavailable');
            }
            if ($row['gateway_payment_id'] === null) {
                if (!$row['active'] || $row['request_body'] === null || $row['captured_at'] !== null) {
                    throw new \DomainException('payment_result_unknown');
                }
                $this->db->prepare("UPDATE paid_payment_attempts SET send_state='authorized' WHERE hold_id=?")
                    ->execute([$hold]);
            }
            $this->db->commit();
            return $row;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    /** Только окончательная неоплата по данным шлюза; таймаут и промежуточный статус сюда не передаются. */
    public function recordDefinitiveNonPayment(string $event, string $hold): void
    {
        $this->db->beginTransaction();
        try {
            $this->lockEvent($event);
            $this->db->prepare('UPDATE paid_payment_attempts p SET nonpayment_confirmed_at=statement_timestamp()
                FROM paid_hold_requests h WHERE h.event_id=? AND h.hold_id=? AND p.hold_id=h.hold_id
                AND p.nonpayment_confirmed_at IS NULL AND p.captured_at IS NULL')->execute([$event, $hold]);
            $this->db->commit();
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    private function lockEvent(string $event): void
    {
        $lock = $this->db->prepare('SELECT id FROM events WHERE id=? FOR UPDATE');
        $lock->execute([$event]);
        if ($lock->fetchColumn() === false) {
            throw new \DomainException('not_found');
        }
    }

    /** Внутренняя операция до обращения к шлюзу; заказчик определяется проверенной сессией. */
    public function reserve(string $event, string $booker, string $key, array $rows): string
    {
        if ($booker === '' || $key === '') {
            throw new \InvalidArgumentException('Не указан заказчик или ключ команды.');
        }
        [$people, $modes] = RegistrationParticipants::parse($rows);
        $payload = json_encode($people, JSON_THROW_ON_ERROR);
        $identity = [$event, $booker, $key];
        $hash = hash('sha256', $payload);
        $this->db->beginTransaction();
        try {
            $this->lockEvent($event);
            $prior = $this->db->prepare('SELECT request_hash, hold_id, reason FROM paid_hold_requests
                WHERE event_id=? AND booker_id=? AND command_key=?');
            $prior->execute($identity);
            if ($row = $prior->fetch()) {
                if ($row['request_hash'] !== $hash) {
                    throw new \DomainException('key_conflict');
                }
                if ($row['reason'] !== null) {
                    throw new \DomainException($row['reason']);
                }
                $this->db->commit();
                return $row['hold_id'];
            }
            $terms = $this->db->prepare("SELECT gen_random_uuid() AS id, content->>'price' AS price,
                paid_hold_open(published, content, statement_timestamp())
                    AND (content->>'price')::numeric = trunc((content->>'price')::numeric, 2)
                    AND (content->>'price')::numeric * ?::integer < 1000000000 AS open,
                statement_timestamp() AS reserved_at, statement_timestamp() + interval '15 minutes' AS expires_at
                FROM events WHERE id=?");
            $terms->execute([count($people), $event]);
            $terms = $terms->fetch();
            $this->db->exec('SAVEPOINT allocation');
            $result = $terms['open'] ? (new SeatInventory($this->db))->allocateInTransaction(
                $event,
                $terms['id'],
                $modes,
                true,
                $booker,
                $terms['expires_at']
            ) : 'registration_closed';
            if ($result !== 'allocated') {
                $this->db->exec('ROLLBACK TO SAVEPOINT allocation');
                $this->db->prepare('INSERT INTO paid_hold_requests(event_id, booker_id, command_key, request_hash, reason)
                    VALUES (?, ?, ?, ?, ?)')->execute([...$identity, $hash, $result]);
                $this->db->commit();
                throw new \DomainException($result);
            }
            $this->db->prepare('INSERT INTO paid_hold_requests(event_id, booker_id, command_key, request_hash,
                hold_id, participants, unit_price, reserved_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute([...$identity, $hash, $terms['id'], $payload, $terms['price'], $terms['reserved_at'], $terms['expires_at']]);
            $this->db->commit();
            return $terms['id'];
        } catch (\Throwable $error) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $error;
        }
    }
}
