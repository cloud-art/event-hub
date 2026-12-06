<?php

namespace App\Registration;

use App\Seats\SeatInventory;

final class PaymentNotifications
{
    public function __construct(private \PDO $db)
    {
    }

    public function processNext(): bool
    {
        $this->db->beginTransaction();
        try {
            $row = $this->db->query('SELECT event_id,payload FROM gateway_notifications WHERE outcome IS NULL
                ORDER BY received_at,event_id LIMIT 1 FOR UPDATE SKIP LOCKED')->fetch();
            if ($row) {
                $event = json_decode($row['payload'], true, flags: JSON_THROW_ON_ERROR);
                $outcome = $this->applyStatus($event['event'], $event['object']);
                $this->db->prepare('UPDATE gateway_notifications SET outcome=? WHERE event_id=?')->execute([$outcome,$row['event_id']]);
            }
            $this->db->commit();
            return (bool) $row;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    /** Для подписанного уведомления или проверенного ответа GET; переход атомарен с записью результата. */
    public function applyStatus(string $event, array $object): string
    {
        if (!$this->db->inTransaction()) {
            throw new \LogicException('Для обработки платежа нужна транзакция.');
        }
        if (!in_array($event, ['payment.succeeded','payment.canceled'], true)) {
            return 'deferred_event';
        }
        $canceled = $event === 'payment.canceled';
        $hold = $object['metadata']['order_id'] ?? null;
        $payment = $object['id'] ?? null;
        $time = $object['captured_at'] ?? null;
        if (!is_string($hold) || !is_string($payment) || !preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $payment)
        ) {
            return 'invalid_payment';
        }
        if ($canceled) {
            if (($object['paid'] ?? null) !== false || ($object['status'] ?? null) !== 'canceled' || $time !== null) {
                return 'invalid_payment';
            }
        } else {
            if (!is_string($time) || !preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/D', $time)
            || ($object['paid'] ?? null) !== true || ($object['status'] ?? null) !== 'succeeded') {
                return 'invalid_payment';
            }
            try {
                new \DateTimeImmutable($time);
                if (\DateTimeImmutable::getLastErrors()) {
                    return 'invalid_payment';
                }
            } catch (\Exception) {
                return 'invalid_payment';
            }
        }
        $lock = $this->db->prepare('SELECT e.id FROM events e JOIN paid_hold_requests h ON h.event_id=e.id
            WHERE h.hold_id::text=? FOR UPDATE OF e');
        $lock->execute([$hold]);
        if ($lock->fetchColumn() === false) {
            return 'unknown_hold';
        }
        $query = $this->db->prepare("SELECT h.*, p.gateway_payment_id, p.request_body, p.captured_at, p.nonpayment_confirmed_at,p.reconcile_outcome,
            ?::timestamptz BETWEEN h.reserved_at AND h.expires_at AS timely,
            ?::timestamptz > h.expires_at AS late,
            ?::timestamptz < (e.content->>'startsAt')::timestamptz AS before_start,
            h.rescheduled_start=h.expires_at AND h.expires_at=(e.content->>'startsAt')::timestamptz AS shortened_to_start,
            ?::timestamptz > h.withdrawal_requested_at AS paid_after,
            ?::timestamptz = h.withdrawal_requested_at AS same_instant
            FROM paid_hold_requests h JOIN paid_payment_attempts p USING(hold_id) JOIN events e ON e.id=h.event_id
            WHERE h.hold_id=? FOR UPDATE OF p");
        $query->execute([$time,$time,$time,$time,$time,$hold]);
        $group = $query->fetch();
        if (!$group || $group['request_body'] === null) {
            return 'unknown_attempt';
        }
        $amount = json_decode($group['request_body'], true, flags: JSON_THROW_ON_ERROR)['amount'];
        if (($object['amount']['value'] ?? null) !== $amount['value'] || ($object['amount']['currency'] ?? null) !== $amount['currency']
            || ($group['gateway_payment_id'] !== null && $group['gateway_payment_id'] !== $payment)
            || (!$canceled && $group['nonpayment_confirmed_at'] !== null)
            || ($canceled && $group['captured_at'] !== null)) {
            return 'payment_conflict';
        }
        if ($canceled && $group['nonpayment_confirmed_at'] !== null) {
            return 'already_processed';
        }
        if ($group['reconcile_outcome'] === 'withdrawal_time_conflict') {
            return 'withdrawal_time_conflict';
        }
        if ($group['captured_at'] !== null) {
            return 'already_processed';
        }
        $timelyRescheduled = $group['timely'] && $group['shortened_to_start'];
        $afterStart = !$group['before_start'] && !$group['paid_after'] && !$timelyRescheduled;
        if (!$canceled && !$group['same_instant'] && !$group['paid_after']
            && ((!$group['timely'] && !$group['late']) || ($afterStart && !$group['late']))) {
            return 'deferred_recovery';
        }
        $people = json_decode($group['participants'], true, flags: JSON_THROW_ON_ERROR);
        $this->db->exec('SAVEPOINT confirmation');
        try {
            if ($canceled) {
                $this->db->prepare('UPDATE paid_payment_attempts SET gateway_payment_id=?,nonpayment_confirmed_at=now() WHERE hold_id=?')
                    ->execute([$payment,$hold]);
                $this->db->prepare('DELETE FROM seat_allocations WHERE event_id=? AND allocation_key=? AND expires_at IS NOT NULL')
                    ->execute([$group['event_id'],$hold]);
                return 'nonpayment_confirmed';
            }
            if ($group['same_instant']) {
                $this->db->prepare("UPDATE paid_payment_attempts SET gateway_payment_id=?,reconcile_outcome='withdrawal_time_conflict',
                    reconcile_after=NULL WHERE hold_id=?")->execute([$payment,$hold]);
                return 'withdrawal_time_conflict';
            }
            $this->db->prepare('UPDATE paid_payment_attempts SET gateway_payment_id=?,captured_at=? WHERE hold_id=?')->execute([$payment,$time,$hold]);
        } catch (\PDOException $error) {
            if ($error->getCode() !== '23505') {
                throw $error;
            }
            $this->db->exec('ROLLBACK TO SAVEPOINT confirmation');
            return 'payment_conflict';
        }
        if ($group['paid_after']) {
            return $this->applyCapturedWithdrawal($hold);
        }
        if ($group['late']) {
            if ($afterStart && $group['withdrawal_requested_at'] === null) {
                $this->db->prepare('DELETE FROM seat_allocations WHERE event_id=? AND allocation_key=? AND expires_at IS NOT NULL')
                    ->execute([$group['event_id'],$hold]);
                $this->queueRefund($payment, $amount);
                return 'refund_after_start';
            }
            $modes = [];
            foreach ($people as [,$email,$mode]) {
                $modes[$email] = $mode;
            }
            if ($afterStart) {
                // После фиксации captured_at баланс уже не учитывает свою истёкшую бронь.
                $balance = $this->db->prepare('SELECT '.SeatInventory::HALL_BALANCE_SQL." FROM events
                    WHERE id=? AND content->>'format' IN ('onsite','hybrid')");
                $balance->execute([$group['event_id']]);
                $remaining = $balance->fetchColumn();
                $hall = count(array_keys($modes, 'hall', true));
                if (!$hall || $remaining === false || $remaining === null || $remaining >= $hall) {
                    $this->db->exec('ROLLBACK TO SAVEPOINT confirmation');
                    return 'deferred_recovery';
                }
                $this->queueRefund($payment, $amount);
                return 'refund_required_insufficient';
            }
            $result = (new SeatInventory($this->db))->recoverInTransaction($group['event_id'], $hold, $modes, $group['booker_id']);
            if ($result !== 'allocated') {
                $this->queueRefund($payment, $amount);
                return 'refund_required_'.$result;
            }
        } else {
            $seat = $this->db->prepare('UPDATE seat_allocations SET expires_at=NULL WHERE event_id=? AND allocation_key=?
            AND participant=? AND mode=? AND booker_id=? AND expires_at=?');
            foreach ($people as [,$email,$mode]) {
                $seat->execute([$group['event_id'],$hold,strtolower($email),$mode,$group['booker_id'],$group['expires_at']]);
                if ($seat->rowCount() !== 1) {
                    $this->db->exec('ROLLBACK TO SAVEPOINT confirmation');
                    return 'seat_conflict';
                }
            }
        }
        $this->db->prepare('INSERT INTO registration_groups(id,paid_hold_id,event_id,booker_id,request_hash) VALUES (?,?,?,?,?)')
            ->execute([$hold,$hold,$group['event_id'],$group['booker_id'],$group['request_hash']]);
        $insert = $this->db->prepare('WITH participant AS (INSERT INTO registrations(group_id,name,email,mode)
            VALUES (?,?,?,?) RETURNING id) INSERT INTO registration_confirmations(registration_id) SELECT id FROM participant');
        foreach ($people as $person) {
            $insert->execute([$hold,...$person]);
        }
        if ($group['withdrawal_requested_at'] !== null) {
            $result = $this->applyCapturedWithdrawal($hold);
            if ($result !== 'already_paid') {
                return $result;
            }
        }
        return $group['late'] ? 'recovered' : 'confirmed';
    }

    /** Оба вызывающих обработчика уже держат блокировку мероприятия; время запроса берём только из брони. */
    public function applyCapturedWithdrawal(string $hold): string
    {
        if (!$this->db->inTransaction()) {
            throw new \LogicException('Для применения отказа нужна транзакция.');
        }
        $query = $this->db->prepare("SELECT h.*, p.gateway_payment_id, p.request_body,
            p.captured_at=h.withdrawal_requested_at AS same_instant, p.captured_at>h.withdrawal_requested_at AS paid_after,
            h.withdrawal_event_start >= h.withdrawal_requested_at + interval '30 minutes' AS may_cancel,
            h.withdrawal_event_start >= h.withdrawal_requested_at + interval '24 hours' AS may_refund
            FROM paid_hold_requests h JOIN paid_payment_attempts p USING(hold_id)
            WHERE h.hold_id=? AND h.withdrawal_requested_at IS NOT NULL AND p.captured_at IS NOT NULL FOR UPDATE OF p");
        $query->execute([$hold]);
        $group = $query->fetch();
        if (!$group) {
            throw new \LogicException('Не подтверждены оплата и отказ.');
        }
        if ($group['same_instant']) {
            $this->db->prepare("UPDATE paid_payment_attempts SET reconcile_outcome='withdrawal_time_conflict',reconcile_after=NULL
                WHERE hold_id=?")->execute([$hold]);
            return 'withdrawal_time_conflict';
        }
        if (!$group['paid_after'] && !$group['may_cancel']) {
            return 'already_paid';
        }
        $cancel = $this->db->prepare('UPDATE registrations SET cancelled_at=? WHERE group_id=? AND cancelled_at IS NULL');
        $cancel->execute([$group['withdrawal_requested_at'],$hold]);
        $cancelled = $cancel->rowCount();
        $this->db->prepare('DELETE FROM seat_allocations WHERE event_id=? AND allocation_key=?')->execute([$group['event_id'],$hold]);
        $this->db->prepare("DELETE FROM registration_confirmations WHERE registration_id IN (SELECT id FROM registrations WHERE group_id=?)
            AND delivery_key='confirmation' AND sent_at IS NULL")->execute([$hold]);
        if (!$group['paid_after'] && $cancelled) {
            $this->db->prepare('WITH recipients AS (
                SELECT r.id,r.email,false AS booker FROM registrations r WHERE r.group_id=? AND r.cancelled_at=?
                UNION ALL
                SELECT r.id,a.email,true FROM (SELECT id FROM registrations WHERE group_id=? ORDER BY id LIMIT 1) r
                    JOIN accounts a ON a.id::text=?
            ) INSERT INTO registration_confirmations(registration_id,delivery_key,booker_group_notice)
                SELECT DISTINCT ON (lower(email COLLATE "C")) id,email,booker FROM recipients
                ORDER BY lower(email COLLATE "C"),booker DESC,id ON CONFLICT DO NOTHING')
                ->execute([$hold,$group['withdrawal_requested_at'],$hold,$group['booker_id']]);
        }
        if ($group['paid_after'] || ($cancelled && $group['may_refund'])) {
            $payment = $group['gateway_payment_id'];
            $amount = json_decode($group['request_body'], true, flags:JSON_THROW_ON_ERROR)['amount']['value'];
            // Каждая уже начатая операция резервирует свою сумму, независимо от ответа шлюза.
            $this->db->prepare("WITH balance AS (
                SELECT least(?::numeric - coalesce(sum((request_body::json->'amount'->>'value')::numeric),0),
                    coalesce(?::int * ?::numeric, ?::numeric)) AS remaining FROM payment_refunds WHERE payment_id=?)
                INSERT INTO payment_refunds(payment_id,request_body)
                SELECT ?::uuid,json_build_object('payment_id',?::text,'amount',json_build_object(
                    'value',round(remaining,2)::text,'currency','RUB'))::text FROM balance WHERE remaining>0")
                ->execute([$amount,$group['paid_after'] ? null : $cancelled,$group['unit_price'],$amount,$payment,$payment,$payment]);
        }
        return $group['paid_after'] ? 'refund_after_withdrawal' : 'paid_group_withdrawn';
    }

    private function queueRefund(string $payment, array $amount): void
    {
        $this->db->prepare('INSERT INTO payment_refunds(payment_id,request_body) VALUES (?,?)')
            ->execute([$payment,json_encode(['payment_id' => $payment,'amount' => $amount], JSON_THROW_ON_ERROR)]);
    }
}
