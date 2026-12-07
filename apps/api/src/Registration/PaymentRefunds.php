<?php

namespace App\Registration;

use GuzzleHttp\ClientInterface;
use GuzzleHttp\Exception\TransferException;

/**
 * Возвраты: отправка в шлюз с Idempotency-Key операции и письмо «Оплата возвращена» заказчику.
 *
 * Сервис (refactor-api-payments-module): соединение, клиент шлюза и отправка письма RegistrationMail передаются
 * в конструкторе. Шаги выполняет фоновый процесс eventhub:payment-refunds (bin/payment-refunds.php).
 */
final class PaymentRefunds
{
    public function __construct(private \PDO $db, private ClientInterface $gateway, private RegistrationMail $mail)
    {
    }

    public function processNext(): bool
    {
        // Захват разрешает POST атомарно относительно отказа; во время HTTP блокировки уже сняты.
        // Истечение аренды не возвращает признак доказанно неотправленной операции.
        $job = $this->db->query("WITH next AS (
            SELECT r.operation_key FROM payment_refunds r JOIN paid_payment_attempts p ON p.gateway_payment_id=r.payment_id
            JOIN paid_hold_requests h ON h.hold_id=p.hold_id JOIN events e ON e.id=h.event_id
            WHERE r.refund_id IS NULL AND NOT r.review_required AND r.available_at<=now()
                AND (r.registration_id IS NOT NULL OR p.reconcile_outcome IS DISTINCT FROM 'withdrawal_time_conflict')
            ORDER BY CASE WHEN r.available_at='-infinity' THEN r.mail_available_at ELSE r.available_at END,r.operation_key
            LIMIT 1 FOR UPDATE OF e,p,r SKIP LOCKED)
            UPDATE payment_refunds r SET available_at=now()+interval '1 minute' FROM next
            WHERE r.operation_key=next.operation_key RETURNING r.*")->fetch();
        if (!$job) {
            return false;
        }
        try {
            $reply = $this->gateway->request('POST', '/v1/refunds', [
                'headers' => ['Idempotency-Key' => $job['operation_key'],'Content-Type' => 'application/json'],
                'body' => $job['request_body'],'timeout' => 3,'connect_timeout' => 2,'allow_redirects' => false,'http_errors' => false,
            ]);
        } catch (TransferException) {
            return true; // Результат неизвестен: повторим те же байты с тем же ключом.
        }
        $status = $reply->getStatusCode();
        if ($status >= 500 || in_array($status, [408,429], true)) {
            return true;
        }
        $body = json_decode((string)$reply->getBody(), true);
        $expected = json_decode($job['request_body'], true, flags:JSON_THROW_ON_ERROR)['amount'];
        if ($status === 200 && ($body['status'] ?? null) === 'succeeded' && PaymentUuid::canonical($body['payment_id'] ?? null) === $job['payment_id']
            && ($body['amount']['value'] ?? null) === $expected['value'] && ($body['amount']['currency'] ?? null) === $expected['currency']
            && is_string($body['id'] ?? null) && preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $body['id'])) {
            $this->db->prepare('UPDATE payment_refunds SET refund_id=?,review_required=false WHERE operation_key=? AND refund_id IS NULL')
                ->execute([$body['id'],$job['operation_key']]);
        } else {
            $this->db->prepare('UPDATE payment_refunds SET review_required=true WHERE operation_key=? AND refund_id IS NULL')
                ->execute([$job['operation_key']]);
        }
        return true;
    }

    public function deliverNext(string $smtp): bool
    {
        $job = $this->db->query("WITH next AS (
            SELECT r.operation_key,a.email,r.request_body::json#>>'{amount,value}' AS amount,
                (r.request_body::json#>>'{amount,value}')::numeric=(p.request_body::json#>>'{amount,value}')::numeric AS full_amount
            FROM payment_refunds r
            JOIN paid_payment_attempts p ON p.gateway_payment_id=r.payment_id JOIN paid_hold_requests h USING(hold_id)
            JOIN accounts a ON a.id::text=h.booker_id AND a.verified_at IS NOT NULL
            WHERE r.refund_id IS NOT NULL AND r.mail_sent_at IS NULL AND r.mail_available_at<=now()
            ORDER BY r.mail_available_at,r.payment_id LIMIT 1 FOR UPDATE OF r SKIP LOCKED)
            UPDATE payment_refunds r SET mail_available_at=now()+interval '1 minute' FROM next
            WHERE r.operation_key=next.operation_key RETURNING r.refund_id,r.registration_id,next.email,next.amount,next.full_amount")->fetch();
        if (!$job) {
            return false;
        }
        $error = $this->mail->deliver(
            $smtp,
            $job['email'],
            'Оплата возвращена',
            $job['registration_id'] !== null ? 'Стоимость отменённого места возвращена.'
                : ($job['full_amount'] ? 'Оплата возвращена полностью.' : 'Возвращена часть оплаты: '.$job['amount'].' руб.'),
            'refund-'.$job['refund_id']
        );
        if ($error === null) {
            $this->db->prepare('UPDATE payment_refunds SET mail_sent_at=now() WHERE refund_id=?')->execute([$job['refund_id']]);
        } else {
            error_log('Письмо о возврате не отправлено: '.$error);
        }
        return true;
    }
}
