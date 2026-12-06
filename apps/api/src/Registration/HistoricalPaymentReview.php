<?php

namespace App\Registration;

use GuzzleHttp\ClientInterface;
use GuzzleHttp\Exception\TransferException;

final class HistoricalPaymentReview
{
    private const CASES = <<<'SQL'
        SELECT 'notification' AS kind,n.event_id AS id,h.hold_id,NULL::uuid AS registration,
            lower(n.payload#>>'{object,id}') AS reported_payment,n.payload#>>'{object,captured_at}' AS reported_capture,
            n.payload#>'{object,amount}' AS reported_amount
        FROM gateway_notifications n LEFT JOIN paid_hold_requests h
            ON h.hold_id::text=lower(n.payload#>>'{object,metadata,order_id}')
        WHERE n.outcome='deferred_recovery'
        UNION ALL
        SELECT 'attempt',hold_id,hold_id,NULL,NULL,NULL,NULL FROM paid_payment_attempts WHERE reconcile_outcome='deferred_recovery'
        UNION ALL
        SELECT 'cancellation',r.id,g.paid_hold_id,r.id,NULL,NULL,NULL FROM registrations r
            JOIN registration_groups g ON g.id=r.group_id WHERE r.cancelled_at IS NOT NULL AND g.paid_hold_id IS NOT NULL
        SQL;

    public function __construct(private \PDO $db, private ClientInterface $gateway)
    {
    }

    public function candidates(): iterable
    {
        $rows = $this->db->query('SELECT kind,id FROM ('.self::CASES.') c ORDER BY kind,id');
        foreach ($rows as $row) {
            yield [$row['kind'], $row['id']];
        }
    }

    private function facts(string $kind, string $id): array
    {
        $q = $this->db->prepare('WITH c AS ('.self::CASES.") SELECT c.*,h.event_id,h.unit_price,
            h.reserved_at,h.expires_at,h.withdrawal_requested_at,h.withdrawal_event_start,h.rescheduled_start,
            e.content->>'startsAt' AS event_start,p.gateway_payment_id,p.captured_at,p.nonpayment_confirmed_at,p.reconcile_outcome,
            p.request_body::json#>>'{amount,value}' AS total,p.request_body::json#>>'{amount,currency}' AS currency,
            jsonb_array_length(h.participants) AS seats,g.id AS confirmed_group,r.cancelled_at,
            coalesce(r.cancellation_event_start,CASE WHEN r.cancelled_at=h.withdrawal_requested_at
                THEN h.withdrawal_event_start END) AS cancellation_start,
            (SELECT count(*) FROM registrations WHERE group_id=g.id) AS registrations,
            EXISTS (SELECT FROM gateway_notifications n WHERE lower(n.payload#>>'{object,metadata,order_id}')=c.hold_id::text
                AND (n.outcome IN ('payment_conflict','withdrawal_time_conflict') OR
                    lower(n.payload#>>'{object,id}') IS DISTINCT FROM coalesce(p.gateway_payment_id::text,c.reported_payment))) AS conflict
            FROM c LEFT JOIN paid_hold_requests h ON h.hold_id=c.hold_id LEFT JOIN events e ON e.id=h.event_id
            LEFT JOIN paid_payment_attempts p ON p.hold_id=h.hold_id LEFT JOIN registration_groups g ON g.paid_hold_id=h.hold_id
            LEFT JOIN registrations r ON r.id=c.registration WHERE c.kind=? AND c.id=?");
        $q->execute([$kind,$id]);
        return $q->fetch(\PDO::FETCH_ASSOC) ?: [];
    }

    /** GET выполняется до блокировок. После него перечитываем все локальные факты. */
    public function inspect(string $kind, string $id, ?string $approval = null): array
    {
        $id = strtolower($id);
        $initial = $this->facts($kind, $id);
        $payment = $initial['gateway_payment_id'] ?? $initial['reported_payment'] ?? null;
        $external = [];
        if (is_string($payment) && preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/D', $payment)) {
            try {
                $reply = $this->gateway->request('GET', '/v1/payments/'.$payment, [
                    'timeout' => 3,'connect_timeout' => 2,'http_errors' => false,'allow_redirects' => false,
                ]);
                if ($reply->getStatusCode() === 200) {
                    $body = json_decode((string) $reply->getBody(), true);
                    $external = is_array($body) ? array_intersect_key($body, array_flip([
                        'id','status','paid','captured_at','amount','refunded_amount',
                    ])) : [];
                    $external['id'] = PaymentUuid::canonical($body['id'] ?? null);
                    $external['metadata'] = ['order_id' => PaymentUuid::canonical($body['metadata']['order_id'] ?? null)];
                }
            } catch (TransferException) {
                // Неизвестный ответ не разрешает исправление.
            }
        }
        $this->db->beginTransaction();
        try {
            if ($approval === null) {
                $this->db->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
            } else {
                $this->db->exec("SET LOCAL lock_timeout='3s'");
                foreach (['SELECT id FROM events WHERE id=? FOR UPDATE' => $initial['event_id'] ?? null,
                    'SELECT hold_id FROM paid_payment_attempts WHERE hold_id=? FOR UPDATE' => $initial['hold_id'] ?? null,
                ] as $sql => $key) {
                    $this->db->prepare($sql)->execute([$key]);
                }
                $done = $this->db->prepare('SELECT refund_operation FROM historical_payment_review
                    WHERE kind=? AND candidate=? AND approval=? AND refund_operation IS NOT NULL');
                $done->execute([$kind,$id,$approval]);
                if ($operation = $done->fetchColumn()) {
                    $this->db->commit();
                    return ['kind' => $kind,'id' => $id,'result' => 'already_applied','operation' => $operation];
                }
            }
            $facts = $this->facts($kind, $id);
            $q = $this->db->prepare('SELECT operation_key,registration_id,refund_id,review_required,
                request_body::json#>>\'{amount,value}\' AS amount,request_body::json#>>\'{amount,currency}\' AS currency,
                lower(request_body::json->>\'payment_id\') AS target FROM payment_refunds
                WHERE payment_id::text=? ORDER BY operation_key'.($approval === null ? '' : ' FOR UPDATE'));
            $q->execute([$payment]);
            $refunds = $q->fetchAll(\PDO::FETCH_ASSOC);
            $reason = $this->classify($facts, $payment, $external, $refunds);
            $evidence = ['local' => $facts,'gateway' => $external,'refunds' => $refunds];
            $proof = hash('sha256', json_encode([$kind,$id,$reason,$evidence], JSON_THROW_ON_ERROR));
            $operation = null;
            if ($approval !== null) {
                if ($reason === 'eligible' && !hash_equals($approval, $proof)) {
                    $reason = 'facts_changed';
                }
                if ($reason === 'eligible') {
                    if ($kind === 'cancellation') {
                        $body = ['payment_id' => $payment,'amount' => ['currency' => 'RUB',
                            'value' => sprintf('%d.%02d', intdiv(self::cents($facts['unit_price']), 100), self::cents($facts['unit_price']) % 100)]];
                        $insert = $this->db->prepare('INSERT INTO payment_refunds(registration_id,payment_id,request_body)
                            VALUES (?,?,?) RETURNING operation_key');
                        $insert->execute([$id,$payment,json_encode($body, JSON_THROW_ON_ERROR)]);
                        $operation = $insert->fetchColumn();
                    } else {
                        $this->db->exec('SAVEPOINT historical_replay');
                        $result = (new PaymentNotifications($this->db))->applyStatus('payment.succeeded', $external);
                        if ($result === 'refund_after_start') {
                            $read = $this->db->prepare('SELECT operation_key FROM payment_refunds WHERE payment_id=? AND registration_id IS NULL');
                            $read->execute([$payment]);
                            $operation = $read->fetchColumn() ?: throw new \LogicException('Отсутствует резерв возврата.');
                        } else {
                            $this->db->exec('ROLLBACK TO SAVEPOINT historical_replay');
                            $reason = 'unexpected_'.$result;
                        }
                    }
                }
                if ($operation !== null) {
                    $reason = 'reserved';
                }
                $this->db->prepare('INSERT INTO historical_payment_review(kind,candidate,approval,result,facts,refund_operation)
                    VALUES (?,?,?,?,?::jsonb,?) ON CONFLICT DO NOTHING')->execute([
                        $kind,$id,$approval,$reason,json_encode($evidence, JSON_THROW_ON_ERROR),$operation,
                    ]);
            }
            $this->db->commit();
            return ['kind' => $kind,'id' => $id,'result' => $reason,'proof' => $proof,'facts' => $evidence,'operation' => $operation];
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    private static function cents(mixed $value): ?int
    {
        if (!is_string($value) || !preg_match('/^(\d{1,12})(?:\.(\d{1,2}))?$/D', $value, $m)) {
            return null;
        }
        return (int) $m[1] * 100 + (int) str_pad($m[2] ?? '', 2, '0');
    }

    private function classify(array $f, ?string $payment, array $gateway, array $refunds): string
    {
        if (!$f || !$f['hold_id'] || !$payment) {
            return 'missing_payment_identity';
        }
        if ($f['conflict'] || in_array($f['reconcile_outcome'], ['payment_conflict','withdrawal_time_conflict'], true)
            || $f['nonpayment_confirmed_at'] || ($f['gateway_payment_id'] && $f['gateway_payment_id'] !== $payment)
            || ($f['reported_payment'] && $f['reported_payment'] !== $payment)) {
            return 'conflicting_payment';
        }
        $total = self::cents($f['total']);
        $returned = self::cents($gateway['refunded_amount']['value'] ?? null);
        if (($gateway['id'] ?? null) !== $payment || ($gateway['metadata']['order_id'] ?? null) !== $f['hold_id']
            || ($gateway['status'] ?? null) !== 'succeeded' || ($gateway['paid'] ?? null) !== true
            || $f['currency'] !== 'RUB' || ($gateway['amount']['currency'] ?? null) !== 'RUB'
            || !$total || self::cents($gateway['amount']['value'] ?? null) !== $total
            || ($gateway['refunded_amount']['currency'] ?? null) !== 'RUB' || $returned === null
            || !is_string($gateway['captured_at'] ?? null)
            || !preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/D', $gateway['captured_at'])) {
            return 'missing_gateway_evidence';
        }
        try {
            $captured = new \DateTimeImmutable($gateway['captured_at']);
            if ($f['kind'] === 'notification') {
                $reported = json_decode($f['reported_amount'] ?? 'null', true);
                if (!$f['reported_capture'] || $captured != new \DateTimeImmutable($f['reported_capture'])
                    || ($reported['currency'] ?? null) !== 'RUB' || self::cents($reported['value'] ?? null) !== $total) {
                    return 'conflicting_payment';
                }
            }
        } catch (\Exception) {
            return 'invalid_gateway_time';
        }
        if (\DateTimeImmutable::getLastErrors() || $captured < new \DateTimeImmutable($f['reserved_at'])) {
            return 'invalid_gateway_time';
        }
        $completed = 0;
        $covered = false;
        foreach ($refunds as $r) {
            $amount = self::cents($r['amount']);
            if (!$amount || $r['target'] !== $payment || $r['currency'] !== 'RUB' || $r['review_required']) {
                return 'unknown_refund';
            }
            if (!$r['refund_id']) {
                return 'pending_refund';
            }
            $completed += $amount;
            if (!$r['registration_id'] && $amount !== $total) {
                return 'unattributed_partial_refund';
            }
            $covered = $covered || !$r['registration_id'] || $r['registration_id'] === $f['registration'];
        }
        if ($completed !== $returned || $returned > $total) {
            return 'refund_balance_mismatch';
        }
        if ($covered) {
            return 'existing_refund';
        }
        if ($f['kind'] === 'cancellation') {
            if (!$f['captured_at'] || $captured != new \DateTimeImmutable($f['captured_at'])
                || $captured >= new \DateTimeImmutable($f['cancelled_at'])) {
                return 'unproven_cancellation_order';
            }
            if (!$f['cancellation_start']) {
                return 'missing_historical_start';
            }
            if (new \DateTimeImmutable($f['cancellation_start']) < (new \DateTimeImmutable($f['cancelled_at']))->modify('+24 hours')) {
                return 'outside_refund_window';
            }
            $unit = self::cents($f['unit_price']);
            if (!$unit || $unit * $f['seats'] !== $total || $f['registrations'] !== $f['seats']) {
                return 'missing_historical_price';
            }
            return $unit <= $total - $completed ? 'eligible' : 'insufficient_balance';
        }
        if ($f['confirmed_group'] || $f['captured_at'] || $refunds
            || ($f['withdrawal_requested_at'] && ($captured >= new \DateTimeImmutable($f['withdrawal_requested_at'])
                || !$f['withdrawal_event_start'] || !$f['event_start']
                || new \DateTimeImmutable($f['withdrawal_event_start']) != new \DateTimeImmutable($f['event_start'])))) {
            return 'group_withdrawal_or_payment_history';
        }
        if (!$f['event_start'] || $captured < new \DateTimeImmutable($f['event_start'])
            || $captured <= new \DateTimeImmutable($f['expires_at'])) {
            return 'not_late_after_start';
        }
        // Текущая карточка могла измениться после оплаты. Одной её даты недостаточно.
        if (!$f['rescheduled_start'] || new \DateTimeImmutable($f['rescheduled_start']) != new \DateTimeImmutable($f['event_start'])) {
            return 'missing_historical_start';
        }
        return 'eligible';
    }
}
