<?php

namespace App\Registration;

/**
 * Состояние платного оформления для ответа checkout (PaidCheckoutHandler) и кабинета.
 *
 * Сервис на общем соединении (refactor-api-payments-module). Константы — общие фрагменты SQL, которые
 * AccountEventsController включает в свои запросы; текст SQL не менялся.
 */
final class CheckoutState
{
    public function __construct(private \PDO $db)
    {
    }

    public const EXPIRED_UNSENT = <<<'SQL'
        (h.expires_at<=statement_timestamp() AND p.send_state IS NOT DISTINCT FROM 'prepared'
            AND p.gateway_payment_id IS NULL AND p.captured_at IS NULL AND p.nonpayment_confirmed_at IS NULL
            AND p.reconcile_outcome IS DISTINCT FROM 'withdrawal_time_conflict')
        SQL;

    public const LINK = <<<'SQL'
        CROSS JOIN LATERAL (SELECT h.expires_at>statement_timestamp() AND h.withdrawal_requested_at IS NULL
            AND p.hold_id IS NULL AS first_payment,
            CASE WHEN h.expires_at>statement_timestamp() AND h.withdrawal_requested_at IS NULL
            AND p.reconcile_outcome IS DISTINCT FROM 'withdrawal_time_conflict'
            AND p.captured_at IS NULL AND p.nonpayment_confirmed_at IS NULL AND p.creation_response->>'status'='pending'
            AND p.creation_response#>>'{confirmation,type}'='redirect'
            AND p.creation_response#>>'{confirmation,confirmation_url}'=nullif(?,'')||'/pay/'||p.gateway_payment_id::text
            THEN p.creation_response#>>'{confirmation,confirmation_url}' END AS url) link
        SQL;

    public const REFUNDS = <<<'SQL'
        CROSS JOIN LATERAL (SELECT
            sum((r.request_body::json#>>'{amount,value}')::numeric) FILTER (WHERE r.refund_id IS NOT NULL) AS returned,
            bool_or(r.refund_id IS NULL) AS pending,
            bool_or(r.refund_id IS NULL AND r.registration_id IS NULL AND r.available_at<>'-infinity') AS possibly_sent
            FROM payment_refunds r WHERE r.payment_id=p.gateway_payment_id) f
        SQL;

    public const PAYMENT = <<<'SQL'
        CASE WHEN f.returned=(p.request_body::json#>>'{amount,value}')::numeric THEN 'refunded'
            WHEN p.reconcile_outcome='withdrawal_time_conflict' THEN CASE WHEN f.possibly_sent THEN 'refunding' ELSE 'checking' END
            WHEN g.id IS NOT NULL AND EXISTS
                (SELECT FROM registrations r WHERE r.group_id=g.id AND r.cancelled_at IS NULL) THEN 'confirmed'
            WHEN f.pending THEN 'refunding'
            WHEN g.id IS NOT NULL OR p.nonpayment_confirmed_at IS NOT NULL THEN 'canceled'
            WHEN p.hold_id IS NULL AND h.withdrawal_requested_at IS NOT NULL THEN 'canceled'
            WHEN p.hold_id IS NULL AND h.expires_at<=statement_timestamp() THEN 'expired'
        SQL
        .' WHEN '.self::EXPIRED_UNSENT." THEN 'expired' ELSE 'checking' END";

    public function read(string $event, string $hold, string $booker, string $origin): array
    {
        $query = $this->db->prepare('SELECT link.first_payment, link.url, '.self::PAYMENT.' AS status
            FROM paid_hold_requests h LEFT JOIN paid_payment_attempts p USING(hold_id)
            LEFT JOIN registration_groups g ON g.paid_hold_id=h.hold_id
            '.self::REFUNDS.' '.self::LINK.' WHERE h.event_id=? AND h.hold_id=? AND h.booker_id=?');
        $query->execute([$origin,$event,$hold,$booker]);
        $row = $query->fetch();
        if (!$row) {
            throw new \DomainException('not_found');
        }
        return ['groupId' => $hold] + ($row['first_payment'] ? ['status' => 'not_started']
            : ($row['url'] !== null && $row['status'] === 'checking'
                ? ['status' => 'awaiting_payment', 'confirmationUrl' => $row['url']] : ['status' => $row['status']]));
    }
}
