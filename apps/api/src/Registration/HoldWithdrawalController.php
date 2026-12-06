<?php

namespace App\Registration;

use App\Account\VerifiedSession;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

final class HoldWithdrawalController
{
    public function withdraw(Request $request, string $id, string $hold): JsonResponse
    {
        $received = sprintf('%.6F', $request->server->get('REQUEST_TIME_FLOAT') ?? microtime(true));
        return VerifiedSession::handle($request, 'DELETE', 'Authorization', static function ($db, $account) use ($id, $hold, $received) {
            $db->beginTransaction();
            try {
                // Та же блокировка, что при выделении мест и начале платежа.
                $db->prepare('SELECT id FROM events WHERE id=? FOR UPDATE')->execute([$id]);
                $query = $db->prepare('SELECT p.hold_id AS attempt, p.captured_at, p.nonpayment_confirmed_at,
                    h.withdrawal_requested_at, h.expires_at > statement_timestamp() AS current,
                    EXISTS (SELECT FROM registrations WHERE group_id=h.hold_id AND cancelled_at IS NULL) AS participating
                    FROM paid_hold_requests h LEFT JOIN paid_payment_attempts p USING (hold_id)
                    WHERE h.event_id=? AND h.hold_id=? AND h.booker_id=?');
                $query->execute([$id, $hold, $account['id']]);
                $row = $query->fetch();
                if (!$row || ($row['captured_at'] !== null && ($row['withdrawal_requested_at'] === null || $row['participating']))) {
                    $db->rollBack();
                    if (!$row) {
                        return new JsonResponse(['error' => 'not_found'], 404);
                    }
                    return new JsonResponse(['error' => 'already_paid'], 409);
                }
                if ($row['withdrawal_requested_at'] === null && ($row['nonpayment_confirmed_at'] !== null
                    || (!$row['current'] && $row['attempt'] === null))) {
                    $db->rollBack();
                    return new JsonResponse(['error' => 'hold_expired'], 409);
                }
                $db->prepare("UPDATE paid_hold_requests h SET withdrawal_requested_at=to_timestamp(?),
                    withdrawal_event_start=(e.content->>'startsAt')::timestamptz FROM events e
                    WHERE h.event_id=e.id AND h.hold_id=? AND h.withdrawal_requested_at IS NULL")->execute([$received,$hold]);
                if ($row['attempt'] !== null && $row['nonpayment_confirmed_at'] === null && $row['captured_at'] === null) {
                    $db->commit();
                    return new JsonResponse(['status' => 'checking'], 202);
                }
                $db->prepare('DELETE FROM seat_allocations WHERE event_id=? AND allocation_key=? AND expires_at IS NOT NULL')
                    ->execute([$id, strtolower($hold)]);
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
