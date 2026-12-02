<?php

namespace App\Registration;

use App\Account\VerifiedSession;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

final class RegistrationCancellationController
{
    public function cancel(Request $request, string $id, string $registration): JsonResponse
    {
        $received = sprintf('%.6F', $request->server->get('REQUEST_TIME_FLOAT') ?? microtime(true));
        return VerifiedSession::handle($request, 'DELETE', 'Authorization', static function ($db, $account) use ($id, $registration, $received) {
            $db->beginTransaction();
            try {
                $lock = $db->prepare("SELECT (content->>'startsAt')::timestamptz >= to_timestamp(?) + interval '30 minutes'
                    AS timely, (content->>'startsAt')::timestamptz AS starts_at FROM events WHERE id=? FOR UPDATE");
                $lock->execute([$received, $id]);
                $event = $lock->fetch();
                $query = $db->prepare("SELECT r.email, r.group_id, r.cancelled_at, a.email AS booker_email FROM registrations r
                    JOIN registration_groups g ON g.id=r.group_id LEFT JOIN accounts a ON a.id::text=g.booker_id WHERE g.event_id=? AND r.id=?
                    AND (g.booker_id=? OR regexp_replace(r.email, '@[^@]+$', '') || '@' ||
                        lower(substring(r.email from '@([^@]+)$')) = ?)");
                $query->execute([$id, $registration, $account['id'], $account['email']]);
                $row = $query->fetch();
                if (!$event || !$row) {
                    $db->rollBack();
                    return new JsonResponse(['error' => 'not_found'], 404);
                }
                if ($row['cancelled_at'] === null) {
                    if (!$event['timely']) {
                        $db->rollBack();
                        return new JsonResponse(['error' => 'cancellation_closed'], 409);
                    }
                    $release = $db->prepare('DELETE FROM seat_allocations WHERE event_id=? AND allocation_key=?
                        AND lower(participant COLLATE "C")=lower(? COLLATE "C") AND expires_at IS NULL');
                    $release->execute([$id, $row['group_id'], $row['email']]);
                    if ($release->rowCount() !== 1) throw new \LogicException('Место подтверждённой записи не найдено.');
                    $db->prepare('UPDATE registrations SET cancelled_at=to_timestamp(?), cancellation_event_start=? WHERE id=?')
                        ->execute([$received, $event['starts_at'], $registration]);
                    $db->prepare("DELETE FROM registration_confirmations WHERE registration_id=? AND delivery_key='confirmation' AND sent_at IS NULL")->execute([$registration]);
                    $notice = $db->prepare('INSERT INTO registration_confirmations(registration_id, delivery_key) VALUES (?, ?)');
                    $notice->execute([$registration, $row['email']]);
                    // Как при входе: у адреса аккаунта нормализован только домен.
                    $at = strrpos($row['email'], '@');
                    $participant = substr($row['email'], 0, $at).strtolower(substr($row['email'], $at));
                    if ($row['booker_email'] !== null && $row['booker_email'] !== $participant) {
                        $notice->execute([$registration, $row['booker_email']]);
                    }
                }
                $db->commit();
                return new JsonResponse(null, 204);
            } catch (\Throwable $error) {
                if ($db->inTransaction()) $db->rollBack();
                throw $error;
            }
        });
    }
}
