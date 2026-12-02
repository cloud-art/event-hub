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
                    SELECT g.event_id,r.id,r.email,g.booker_id = ? AS booker,
                        regexp_replace(r.email, '@[^@]+$', '') || '@' ||
                            lower(substring(r.email from '@([^@]+)$')) = ? AS participant
                    FROM registration_groups g JOIN registrations r ON r.group_id=g.id WHERE r.cancelled_at IS NULL
                SQL;
            $args = [(string) $account['id'], $account['email']];
            if ($id !== null) {
                $sql .= ' AND g.event_id=?';
                $args[] = $id;
            }
            $sql .= '), rights AS (SELECT event_id,bool_or(booker) AS booker,bool_or(participant) AS participant';
            if ($id !== null) $sql .= ", json_agg(json_build_object('id',id,'email',email) ORDER BY id) AS registrations";
            $sql .= ' FROM active WHERE booker OR participant GROUP BY event_id) SELECT e.content, rights.booker, rights.participant';
            if ($id !== null) $sql .= ', rights.registrations';
            if ($id !== null) $sql .= ', CASE WHEN rights.participant THEN e.stream_url END AS stream_url';
            $sql .= " FROM rights JOIN events e ON e.id=rights.event_id WHERE rights.booker OR rights.participant
                ORDER BY (e.content->>'startsAt')::timestamptz, e.id";
            $query = $db->prepare($sql);
            $query->execute($args);
            $keys = ['id','title','startsAt','timezone','city','format'];
            if ($id !== null) array_push($keys, 'venue','description','program','speakers');
            $events = [];
            foreach ($query as $row) {
                $event = array_intersect_key(json_decode($row['content'], true, flags: JSON_THROW_ON_ERROR), array_flip($keys));
                $event += ['isBooker' => $row['booker'], 'isParticipant' => $row['participant']];
                if ($id !== null) $event['registrations'] = json_decode($row['registrations'], true, flags: JSON_THROW_ON_ERROR);
                if (isset($row['stream_url'])) $event['streamUrl'] = $row['stream_url'];
                $events[] = $event;
            }
            if ($id === null) return new JsonResponse(['events' => $events]);
            return isset($events[0]) ? new JsonResponse($events[0]) : new JsonResponse(['error' => 'not_found'], 404);
        });
    }
}
