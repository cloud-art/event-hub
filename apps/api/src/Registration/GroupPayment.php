<?php

namespace App\Registration;

use GuzzleHttp\ClientInterface;
use GuzzleHttp\Exception\TransferException;

final class GroupPayment
{
    /** Клиент настроен на доверенный адрес шлюза и Basic-аутентификацию магазина. */
    public function __construct(private \PDO $db, private ClientInterface $gateway)
    {
    }

    /** Повтор из браузера только читает попытку; неизвестный результат проверяет обработчик сверки. */
    public function checkout(string $event, string $hold, string $returnUrl, string $publicOrigin): ?string
    {
        if ((new PaidHold($this->db))->beginPayment($event, $hold, $returnUrl)) {
            try {
                $this->send($event, $hold);
            } catch (\DomainException $error) {
                if ($error->getMessage() !== 'payment_result_unknown') {
                    throw $error;
                }
            }
        }
        $query = $this->db->prepare("SELECT CASE WHEN p.creation_response->>'status' = 'pending'
            AND p.creation_response->'confirmation'->>'type' = 'redirect'
            THEN p.creation_response->'confirmation'->>'confirmation_url' END AS url,
            p.gateway_payment_id, p.nonpayment_confirmed_at, p.captured_at,
            h.expires_at > statement_timestamp() AND h.withdrawal_requested_at IS NULL AS active
            FROM paid_hold_requests h JOIN paid_payment_attempts p USING (hold_id)
            WHERE h.event_id=? AND h.hold_id=?");
        $query->execute([$event, $hold]);
        $attempt = $query->fetch();
        if (!$attempt) {
            throw new \DomainException('payment_unavailable');
        }
        if (!$attempt['active'] || $attempt['captured_at'] !== null || $attempt['nonpayment_confirmed_at'] !== null
            || !$attempt['gateway_payment_id']) {
            return null;
        }
        // У двойника единственная страница оплаты; не отдаём в браузер произвольный URL.
        $expected = $publicOrigin.'/pay/'.$attempt['gateway_payment_id'];
        return $attempt['url'] === $expected ? $expected : null;
    }

    /** Внутренняя операция: возвращает ID платежа, но не подтверждает оплату или участие. */
    public function create(string $event, string $hold): string
    {
        (new PaidHold($this->db))->beginPayment($event, $hold);
        return $this->send($event, $hold);
    }

    private function send(string $event, string $hold): string
    {
        $query = $this->db->prepare('SELECT p.*, h.expires_at > statement_timestamp() AS active
            FROM paid_payment_attempts p JOIN paid_hold_requests h USING (hold_id)
            WHERE h.event_id=? AND h.hold_id=? AND h.withdrawal_requested_at IS NULL');
        $query->execute([$event, $hold]);
        $attempt = $query->fetch();
        if (!$attempt || $attempt['nonpayment_confirmed_at'] !== null) {
            throw new \DomainException('payment_unavailable');
        }
        if ($attempt['gateway_payment_id'] !== null) {
            return $attempt['gateway_payment_id'];
        }
        // Просроченный повтор POST мог бы впервые создать платёж. Здесь нужна сверка, а не новый POST.
        if (!$attempt['active'] || $attempt['request_body'] === null) {
            throw new \DomainException('payment_result_unknown');
        }
        $expected = json_decode($attempt['request_body'], true, flags: JSON_THROW_ON_ERROR);
        try {
            $reply = $this->gateway->request('POST', '/v1/payments', [
                'headers' => ['Idempotency-Key' => $attempt['hold_id'], 'Content-Type' => 'application/json'],
                'body' => $attempt['request_body'], 'timeout' => 3, 'connect_timeout' => 2,
                'allow_redirects' => false, 'http_errors' => false,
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
        if ($save->rowCount() !== 1) {
            throw new \DomainException('payment_result_unknown');
        }
        return $id;
    }
}
