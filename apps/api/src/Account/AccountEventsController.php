<?php

namespace App\Account;

use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

final class AccountEventsController
{
    public function read(Request $request, ?string $id = null): JsonResponse
    {
        return VerifiedSession::handle($request, 'GET', 'Authorization', static function ($db, $account) use ($id) {
            // Как при входе: регистр локальной части значим, домена — нет.
            $sql = <<<'SQL'
                WITH active AS (
                    SELECT g.event_id, r.id, r.email, g.booker_id = ? AS booker,
                        regexp_replace(r.email, '@[^@]+$', '') || '@' ||
                            lower(substring(r.email from '@([^@]+)$')) = ? AS participant
                    FROM registration_groups g JOIN registrations r ON r.group_id=g.id WHERE r.cancelled_at IS NULL
                SQL;
            $args = [(string) $account['id'], $account['email']];
            if ($id !== null) {
                $sql .= ' AND g.event_id=?';
                $args[] = $id;
            }
            $sql .= '), rights AS (SELECT event_id, bool_or(booker) AS booker, bool_or(participant) AS participant';
            if ($id !== null) $sql .= ", json_agg(json_build_object('id',id,'email',email) ORDER BY id) AS registrations";
            $sql .= ' FROM active WHERE booker OR participant GROUP BY event_id), payments AS (
                SELECT h.event_id, json_agg(json_build_object(\'groupId\',h.hold_id,\'status\',CASE
                    WHEN f.refund_id IS NOT NULL THEN \'refunded\' WHEN f.payment_id IS NOT NULL THEN \'refunding\'
                    WHEN g.id IS NOT NULL AND NOT EXISTS
                        (SELECT FROM registrations r WHERE r.group_id=g.id AND r.cancelled_at IS NULL) THEN \'canceled\'
                    WHEN g.id IS NOT NULL THEN \'confirmed\' WHEN p.nonpayment_confirmed_at IS NOT NULL THEN \'canceled\'
                    ELSE \'checking\' END, \'canceledSeats\', COALESCE((
                        SELECT json_agg(json_build_object(\'email\',r.email,\'status\',CASE
                            WHEN s.refund_id IS NOT NULL THEN \'refunded\' WHEN s.operation_key IS NOT NULL THEN \'refunding\'
                            WHEN r.cancellation_event_start < r.cancelled_at + interval \'24 hours\' THEN \'no_refund\'
                            ELSE \'canceled\' END) ORDER BY r.email COLLATE "C")
                        FROM registrations r LEFT JOIN payment_refunds s ON s.registration_id=r.id
                        WHERE r.group_id=g.id AND r.cancellation_event_start IS NOT NULL AND r.cancelled_at IS NOT NULL
                    ), \'[]\'::json)) ORDER BY h.reserved_at,h.hold_id) AS items
                FROM paid_hold_requests h JOIN paid_payment_attempts p USING(hold_id)
                LEFT JOIN payment_refunds f ON f.payment_id=p.gateway_payment_id AND f.registration_id IS NULL
                LEFT JOIN registration_groups g ON g.paid_hold_id=h.hold_id WHERE h.booker_id=?';
            $args[] = (string)$account['id'];
            if ($id !== null) {
                $sql .= ' AND h.event_id=?';
                $args[] = $id;
            }
            $sql .= ' GROUP BY h.event_id) SELECT e.content, payments.items,
                (payments.event_id IS NOT NULL OR coalesce(rights.booker,false)) AS booker, coalesce(rights.participant,false) AS participant';
            if ($id !== null) $sql .= ', rights.registrations';
            if ($id !== null) $sql .= ', CASE WHEN rights.participant THEN e.stream_url END AS stream_url';
            $sql .= " FROM rights FULL JOIN payments USING(event_id) JOIN events e ON e.id=coalesce(rights.event_id,payments.event_id)
                ORDER BY (e.content->>'startsAt')::timestamptz, e.id";
            $query = $db->prepare($sql);
            $query->execute($args);
            $keys = ['id','title','startsAt','timezone','city','format'];
            if ($id !== null) array_push($keys, 'venue','description','program','speakers');
            $events = [];
            foreach ($query as $row) {
                $event = array_intersect_key(json_decode($row['content'], true, flags: JSON_THROW_ON_ERROR), array_flip($keys));
                $event += ['isBooker' => $row['booker'], 'isParticipant' => $row['participant']];
                if ($row['items'] !== null) $event['payments'] = json_decode($row['items'], true, flags: JSON_THROW_ON_ERROR);
                if ($id !== null) $event['registrations'] = json_decode($row['registrations'] ?? '[]', true, flags: JSON_THROW_ON_ERROR);
                if (isset($row['stream_url'])) $event['streamUrl'] = $row['stream_url'];
                $events[] = $event;
            }
            if ($id === null) return new JsonResponse(['events' => $events]);
            return isset($events[0]) ? new JsonResponse($events[0]) : new JsonResponse(['error' => 'not_found'], 404);
        });
    }
}
