<?php

namespace App\Account;

use App\Content\EventProjection;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

final class AccountEventsController
{
    public function read(Request $request, ?string $id = null): JsonResponse
    {
        $lang = $request->headers->get('Accept-Language') === 'en' ? 'en' : 'ru';
        return VerifiedSession::handle($request, 'GET', 'Authorization', static function ($db, $account) use ($id, $lang) {
            $sql = <<<'SQL'
                WITH active AS (
                    SELECT g.event_id, r.id, r.email,r.cancelled_at,g.booker_id,
                        g.command_key IS NOT NULL AND g.paid_hold_id IS NULL AS free_group,g.booker_id = ? AS booker,
                        r.participant_account_id = ? AS participant
                    FROM registration_groups g JOIN registrations r ON r.group_id=g.id WHERE true
                SQL;
            $args = [(string) $account['id'], $account['id']];
            if ($id !== null) {
                $sql .= ' AND g.event_id=?';
                $args[] = $id;
            }
            $sql .= "), rights AS (SELECT event_id, bool_or(booker) AS booker,
                bool_or(participant AND cancelled_at IS NULL) AS participant,
                bool_and(free_group) FILTER (WHERE participant AND cancelled_at IS NULL) AS free_participation,
                bool_or(cancelled_at IS NULL) AS active, bool_or(cancelled_at IS NOT NULL) AS history_present,
                min(id::text) FILTER (WHERE participant AND cancelled_at IS NULL) AS own_id,
                CASE WHEN count(DISTINCT booker_id) FILTER (WHERE participant AND cancelled_at IS NULL)=1
                    THEN min(booker_id) FILTER (WHERE participant AND NOT booker AND cancelled_at IS NULL) END AS inviter_id";
            if ($id !== null) {
                $sql .= ", json_agg(json_build_object('id',id,'email',email) ORDER BY id)
                FILTER (WHERE cancelled_at IS NULL) AS registrations,
                json_agg(json_build_object('id',id,'email',email,'status','canceled') ORDER BY id)
                FILTER (WHERE cancelled_at IS NOT NULL) AS history";
            }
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
            $sql .= ' GROUP BY h.event_id), held AS (
                SELECT h.event_id,json_agg(json_strip_nulls(json_build_object(
                    \'id\',h.hold_id,\'expiresAt\',h.expires_at,\'amount\',round(h.unit_price * jsonb_array_length(h.participants),2)::text,
                    \'members\',(SELECT json_agg(json_build_object(\'name\',person->>0,\'email\',person->>1) ORDER BY n)
                        FROM jsonb_array_elements(h.participants) WITH ORDINALITY AS members(person,n)),
                    \'paymentUrl\',link.url,\'canWithdraw\',h.withdrawal_requested_at IS NULL AND p.nonpayment_confirmed_at IS NULL
                        AND (h.expires_at>statement_timestamp() OR p.hold_id IS NOT NULL),
                    \'status\',CASE WHEN link.url IS NOT NULL THEN \'awaiting_payment\'
                        WHEN h.expires_at<=statement_timestamp() AND (p.hold_id IS NULL OR p.nonpayment_confirmed_at IS NOT NULL)
                        THEN \'expired\' ELSE \'checking\' END)) ORDER BY h.reserved_at,h.hold_id) AS holds
                FROM paid_hold_requests h LEFT JOIN paid_payment_attempts p USING(hold_id)
                CROSS JOIN LATERAL (SELECT CASE WHEN h.expires_at>statement_timestamp() AND h.withdrawal_requested_at IS NULL
                    AND p.captured_at IS NULL AND p.nonpayment_confirmed_at IS NULL AND p.creation_response->>\'status\'=\'pending\'
                    AND p.creation_response#>>\'{confirmation,type}\'=\'redirect\'
                    AND p.creation_response#>>\'{confirmation,confirmation_url}\'=nullif(?,\'\')||\'/pay/\'||p.gateway_payment_id::text
                    THEN p.creation_response#>>\'{confirmation,confirmation_url}\' END AS url) link
                WHERE h.hold_id IS NOT NULL AND h.booker_id=? AND p.captured_at IS NULL
                    AND (p.nonpayment_confirmed_at IS NULL OR h.expires_at<=statement_timestamp())
                    AND (h.withdrawal_requested_at IS NULL OR (p.hold_id IS NOT NULL AND p.nonpayment_confirmed_at IS NULL))';
            array_push($args, (string)getenv('GATEWAY_PUBLIC_ORIGIN'), (string)$account['id']);
            if ($id !== null) {
                $sql .= ' AND h.event_id=?';
                $args[] = $id;
            }
            $sql .= ' GROUP BY h.event_id) SELECT e.content, payments.items, held.holds,rights.active,rights.history_present,
                CASE WHEN (e.content->>\'startsAt\')::timestamptz >= statement_timestamp()+interval \'30 minutes\' THEN rights.own_id END AS own_id,
                (e.content->>\'startsAt\')::timestamptz >= statement_timestamp()+interval \'30 minutes\' AS timely,
                (held.event_id IS NOT NULL OR payments.event_id IS NOT NULL OR coalesce(rights.booker,false)) AS booker, coalesce(rights.participant,false) AS participant';
            if ($id === null) {
                $sql .= ', rights.free_participation, (SELECT email FROM accounts WHERE id::text=rights.inviter_id) AS inviter';
            }
            if ($id !== null) {
                $sql .= ', rights.registrations,rights.history';
            }
            if ($id !== null) {
                $sql .= ', CASE WHEN rights.participant THEN e.stream_url END AS stream_url';
            }
            $sql .= " FROM rights FULL JOIN payments USING(event_id) FULL JOIN held USING(event_id) JOIN events e ON e.id=coalesce(rights.event_id,payments.event_id,held.event_id)
                ORDER BY (e.content->>'startsAt')::timestamptz, e.id";
            $query = $db->prepare($sql);
            $query->execute($args);
            $keys = ['id','title','startsAt','timezone','city','format','theme','venue'];
            if ($id !== null) {
                array_push($keys, 'venue', 'description', 'program', 'speakers');
            }
            $events = [];
            $historyEvents = [];
            foreach ($query as $row) {
                $content = json_decode($row['content'], true, flags: JSON_THROW_ON_ERROR);
                $content = EventProjection::localize(array_intersect_key($content, array_flip([...$keys,'translations'])), $lang);
                $event = array_intersect_key($content, array_flip([...$keys,'fallbackFields']));
                $event += ['isBooker' => $row['booker'], 'isParticipant' => $row['participant']];
                if ($row['items'] !== null) {
                    $event['payments'] = json_decode($row['items'], true, flags: JSON_THROW_ON_ERROR);
                }
                if ($row['own_id'] !== null) {
                    $event['cancellableOwnSeatId'] = $row['own_id'];
                }
                if ($id !== null) {
                    $event['registrations'] = json_decode($row['registrations'] ?? '[]', true, flags: JSON_THROW_ON_ERROR);
                    foreach ($event['registrations'] as &$seat) {
                        $seat['canCancel'] = (bool)$row['timely'];
                    }
                    unset($seat);
                    $event['history'] = json_decode($row['history'] ?? '[]', true, flags:JSON_THROW_ON_ERROR);
                    if ($row['holds'] !== null) {
                        $event['holds'] = json_decode($row['holds'], true, flags:JSON_THROW_ON_ERROR);
                    }
                }
                if (isset($row['stream_url'])) {
                    $event['streamUrl'] = $row['stream_url'];
                }
                if ($row['history_present']) {
                    $historyEvents[] = $event;
                }
                if ($row['free_participation'] ?? false) {
                    $event['freeParticipation'] = true;
                }
                if (isset($row['inviter'])) {
                    $event['invitationSource'] = $row['inviter'];
                }
                if ($id !== null || $row['active'] || $row['items'] !== null || $row['holds'] !== null) {
                    $events[] = $event;
                }
            }
            if ($id === null) {
                return new JsonResponse(['events' => $events,'historyEvents' => $historyEvents]);
            }
            return isset($events[0]) ? new JsonResponse($events[0]) : new JsonResponse(['error' => 'not_found'], 404);
        });
    }
}
