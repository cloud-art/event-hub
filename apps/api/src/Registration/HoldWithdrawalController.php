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
                $query = $db->prepare('SELECT p.hold_id AS attempt, p.captured_at, p.nonpayment_confirmed_at,p.send_state,p.gateway_payment_id,
                    h.withdrawal_requested_at, h.expires_at > to_timestamp(?) AS current
                    FROM paid_hold_requests h LEFT JOIN paid_payment_attempts p USING (hold_id)
                    WHERE h.event_id=? AND h.hold_id=? AND h.booker_id=? FOR UPDATE OF h');
                $query->execute([$received,$id, $hold, $account['id']]);
                $row = $query->fetch();
                if (!$row) {
                    $db->rollBack();
                    return new JsonResponse(['error' => 'not_found'], 404);
                }
                if ($row['withdrawal_requested_at'] === null && ($row['nonpayment_confirmed_at'] !== null
                    || (!$row['current'] && $row['attempt'] === null))) {
                    $db->rollBack();
                    return new JsonResponse(['error' => 'hold_expired'], 409);
                }
                $db->prepare("UPDATE paid_hold_requests h SET withdrawal_requested_at=to_timestamp(?),
                    withdrawal_event_start=(e.content->>'startsAt')::timestamptz FROM events e
                    WHERE h.event_id=e.id AND h.hold_id=? AND h.withdrawal_requested_at IS NULL")->execute([$received,$hold]);
                if ($row['captured_at'] !== null) {
                    $outcome = (new PaymentNotifications($db))->applyCapturedWithdrawal($hold);
                    $db->commit();
                    return match ($outcome) {
                        'withdrawal_time_conflict' => new JsonResponse(['status' => 'checking'], 202),
                        'already_paid' => new JsonResponse(['error' => 'already_paid'], 409),
                        default => new JsonResponse(null, 204),
                    };
                }
                if ($row['send_state'] === 'prepared' && $row['gateway_payment_id'] === null) {
                    $db->prepare("UPDATE paid_payment_attempts SET send_state='revoked',nonpayment_confirmed_at=statement_timestamp(),
                        reconcile_after=NULL WHERE hold_id=?")->execute([$hold]);
                } elseif ($row['attempt'] !== null && $row['nonpayment_confirmed_at'] === null) {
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
