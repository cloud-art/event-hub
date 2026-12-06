<?php

namespace App\Registration;

use GuzzleHttp\ClientInterface;
use GuzzleHttp\Exception\TransferException;

final class PaymentReconciliation
{
    public function __construct(private \PDO $db, private ClientInterface $gateway)
    {
    }

    public function processNext(): bool
    {
        $job = $this->db->query("WITH next AS (
            SELECT p.hold_id,h.event_id FROM paid_payment_attempts p JOIN paid_hold_requests h USING(hold_id)
            WHERE p.reconcile_after<=now() AND p.captured_at IS NULL AND p.nonpayment_confirmed_at IS NULL
            AND p.request_body IS NOT NULL AND p.send_state IS DISTINCT FROM 'revoked'
            AND (p.gateway_payment_id IS NOT NULL OR (h.expires_at>now() AND h.withdrawal_requested_at IS NULL))
            ORDER BY p.reconcile_after,p.hold_id LIMIT 1 FOR UPDATE OF p SKIP LOCKED)
            UPDATE paid_payment_attempts p SET reconcile_after=now()+interval '1 minute' FROM next
            WHERE p.hold_id=next.hold_id RETURNING p.hold_id,next.event_id,p.gateway_payment_id")->fetch();
        if (!$job) {
            return false;
        }
        if ($job['gateway_payment_id'] === null) {
            try {
                (new GroupPayment($this->db, $this->gateway))->create($job['event_id'], $job['hold_id']);
            } catch (\DomainException $error) {
                if (!in_array($error->getMessage(), ['payment_unavailable','payment_result_unknown'], true)) {
                    throw $error;
                }
            }
            return true;
        }
        try {
            $reply = $this->gateway->request('GET', '/v1/payments/'.$job['gateway_payment_id'], [
                'timeout' => 3,'connect_timeout' => 2,'http_errors' => false,'allow_redirects' => false,
            ]);
        } catch (TransferException) {
            return true;
        }
        if ($reply->getStatusCode() !== 200) {
            return true;
        }
        $payment = json_decode((string)$reply->getBody(), true);
        if (PaymentUuid::canonical($payment['id'] ?? null) !== $job['gateway_payment_id']
            || PaymentUuid::canonical($payment['metadata']['order_id'] ?? null) !== $job['hold_id']
            || !in_array($payment['status'] ?? null, ['succeeded','canceled'], true)) {
            return true;
        }
        $this->db->beginTransaction();
        try {
            $outcome = (new PaymentNotifications($this->db))->applyStatus('payment.'.$payment['status'], $payment);
            $this->db->prepare('UPDATE paid_payment_attempts SET reconcile_outcome=?,
                reconcile_after=CASE WHEN ? THEN reconcile_after ELSE NULL END WHERE hold_id=?')
                ->execute([$outcome,$outcome === 'invalid_payment' ? 'true' : 'false',$job['hold_id']]);
            $this->db->commit();
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
        return true;
    }
}
