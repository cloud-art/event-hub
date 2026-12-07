<?php

namespace App\Registration;

use App\Account\AccountConfig;
use App\Account\AccountOrigin;
use App\Account\SessionGuard;
use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

/**
 * Отмена записи участником или заказчиком и административная отмена (роль admin на назначенном мероприятии).
 *
 * Граница 30 минут включительно считается от времени получения запроса (REQUEST_TIME_FLOAT); строка мероприятия
 * блокируется FOR UPDATE, место освобождается и письма ставятся в очередь в одной транзакции на соединении,
 * которое передаёт SessionGuard. Без аргументов (прямой вызов из тестов) сессия создаётся с собственной
 * фабрикой на каждый вызов, как у прежнего статического VerifiedSession::handle.
 */
final class RegistrationCancellationController
{
    public function __construct(private ?SessionGuard $sessions = null)
    {
    }

    public function cancel(Request $request, string $id, string $registration): JsonResponse
    {
        return $this->cancelFor($request, $id, $registration, false);
    }

    public function cancelAsAdmin(Request $request, string $id, string $registration): JsonResponse
    {
        return $this->cancelFor($request, $id, $registration, true);
    }

    private function cancelFor(Request $request, string $id, string $registration, bool $admin): JsonResponse
    {
        $received = sprintf('%.6F', $request->server->get('REQUEST_TIME_FLOAT') ?? microtime(true));
        $sessions = $this->sessions ?? new SessionGuard(new ConnectionFactory(), new AccountOrigin(new AccountConfig()));
        return $sessions->handle($request, 'DELETE', 'Authorization', static function ($db, $account) use ($id, $registration, $received, $admin) {
            $db->beginTransaction();
            try {
                if ($admin) {
                    $role = $db->prepare("SELECT 1 FROM staff_roles, organizer_source, organizer_assignments
                        WHERE staff_roles.account_id=? AND role='admin' AND event_id=?
                        AND checked_at > clock_timestamp()-interval '60 seconds' FOR SHARE");
                    $role->execute([$account['id'], $id]);
                    if ($role->fetchColumn() === false) {
                        $db->rollBack();
                        return new JsonResponse(['error' => 'forbidden'], 403);
                    }
                }
                $lock = $db->prepare("SELECT (content->>'startsAt')::timestamptz >= to_timestamp(?) + interval '30 minutes'
                    AS timely, (content->>'startsAt')::timestamptz AS starts_at FROM events WHERE id=? FOR UPDATE");
                $lock->execute([$received, $id]);
                $event = $lock->fetch();
                $query = $db->prepare("SELECT r.email, r.group_id, r.cancelled_at, a.email AS booker_email FROM registrations r
                    JOIN registration_groups g ON g.id=r.group_id LEFT JOIN accounts a ON a.id::text=g.booker_id WHERE g.event_id=? AND r.id=?
                    ".($admin ? '' : 'AND (g.booker_id=? OR r.participant_account_id=?)'));
                $query->execute($admin ? [$id, $registration] : [$id, $registration, $account['id'], $account['id']]);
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
                    if ($release->rowCount() !== 1) {
                        throw new \LogicException('Место подтверждённой записи не найдено.');
                    }
                    $db->prepare('UPDATE registrations SET cancelled_at=to_timestamp(?), cancellation_event_start=? WHERE id=?')
                        ->execute([$received, $event['starts_at'], $registration]);
                    $db->prepare("DELETE FROM registration_confirmations WHERE registration_id=? AND delivery_key='confirmation' AND sent_at IS NULL")->execute([$registration]);
                    $notice = $db->prepare('INSERT INTO registration_confirmations(registration_id, delivery_key) VALUES (?, ?)');
                    $notice->execute([$registration, $row['email']]);
                    if ($row['booker_email'] !== null && strcasecmp($row['booker_email'], $row['email']) !== 0) {
                        $notice->execute([$registration, $row['booker_email']]);
                    }
                }
                $db->commit();
                return new JsonResponse(null, 204);
            } catch (\Throwable $error) {
                if ($db->inTransaction()) {
                    $db->rollBack();
                }
                throw $error;
            }
        });
    }
}
