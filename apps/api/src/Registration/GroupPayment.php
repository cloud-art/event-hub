<?php

namespace App\Registration;

use GuzzleHttp\ClientInterface;
use GuzzleHttp\Exception\TransferException;

final class GroupPayment
{
    /** Клиент настроен на доверенный адрес шлюза и Basic-аутентификацию магазина. */
    public function __construct(private \PDO $db, private ClientInterface $gateway) {}

    /** Внутренняя операция: возвращает ID платежа, но не подтверждает оплату или участие. */
    public function create(string $event, string $hold): string
    {
        (new PaidHold($this->db))->beginPayment($event, $hold);
        $query = $this->db->prepare('SELECT p.*, h.expires_at > statement_timestamp() AS active
            FROM paid_payment_attempts p JOIN paid_hold_requests h USING (hold_id)
            WHERE h.event_id=? AND h.hold_id=? AND h.withdrawal_requested_at IS NULL');
        $query->execute([$event, $hold]);
        $attempt = $query->fetch();
        if (!$attempt || $attempt['nonpayment_confirmed_at'] !== null) throw new \DomainException('payment_unavailable');
        if ($attempt['gateway_payment_id'] !== null) return $attempt['gateway_payment_id'];
        // Просроченный повтор POST мог бы впервые создать платёж. Здесь нужна сверка, а не новый POST.
        if (!$attempt['active'] || $attempt['request_body'] === null) throw new \DomainException('payment_result_unknown');
        $expected = json_decode($attempt['request_body'], true, flags: JSON_THROW_ON_ERROR);
        try {
            $reply = $this->gateway->request('POST', '/v1/payments', [
                'headers'=>['Idempotency-Key'=>$attempt['hold_id'], 'Content-Type'=>'application/json'],
                'body'=>$attempt['request_body'], 'timeout'=>3, 'connect_timeout'=>2,
                'allow_redirects'=>false, 'http_errors'=>false,
            ]);
        } catch (TransferException $error) {
            throw new \DomainException('payment_result_unknown', previous: $error);
        }
        $raw = (string) $reply->getBody();
        $payment = json_decode($raw, true);
        $id = $payment['id'] ?? null;
        if ($reply->getStatusCode() !== 200 || !is_string($id)
            || !preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $id)
            || ($payment['metadata']['order_id'] ?? null) !== $attempt['hold_id']
            || ($payment['amount']['value'] ?? null) !== $expected['amount']['value']
            || ($payment['amount']['currency'] ?? null) !== 'RUB') {
            throw new \DomainException('payment_result_unknown');
        }
        $save = $this->db->prepare('UPDATE paid_payment_attempts SET gateway_payment_id=?, creation_response=?::jsonb
            WHERE hold_id=? AND nonpayment_confirmed_at IS NULL AND (gateway_payment_id IS NULL OR gateway_payment_id=?)');
        $save->execute([$id, $raw, $attempt['hold_id'], $id]);
        if ($save->rowCount() !== 1) throw new \DomainException('payment_result_unknown');
        return $id;
    }
}
