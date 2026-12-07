<?php

namespace App\Registration;

use App\Account\SessionGuard;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

/**
 * Отказ заказчика от платной брони (маршрут withdraw_paid_hold).
 *
 * Сессию проверяет SessionGuard (через конструктор, refactor-api-payments-module); транзакция, блокировка строки
 * мероприятия FOR UPDATE и время запроса REQUEST_TIME_FLOAT не изменились. PaymentNotifications::applyCapturedWithdrawal
 * создаётся на соединении операции: он обязан выполняться в её транзакции под той же блокировкой.
 */
final class HoldWithdrawalController
{
    public function __construct(private SessionGuard $sessions)
    {
    }

    public function withdraw(Request $request, string $id, string $hold): JsonResponse
    {
        $received = sprintf('%.6F', $request->server->get('REQUEST_TIME_FLOAT') ?? microtime(true));
        $accepted = $request->query->all()['acceptedPaidOutcome'] ?? null;
        return $this->sessions->handle($request, 'DELETE', 'Authorization', static function ($db, $account) use ($id, $hold, $received, $accepted) {
            $db->beginTransaction();
            try {
                // Та же блокировка, что при выделении мест и начале платежа.
                $lock = $db->prepare("SELECT CASE
                    WHEN (content->>'startsAt')::timestamptz >= to_timestamp(?) + interval '24 hours' THEN 'cancel_full_refund'
                    WHEN (content->>'startsAt')::timestamptz >= to_timestamp(?) + interval '30 minutes' THEN 'cancel_no_refund'
                    ELSE 'keep_paid_group' END FROM events WHERE id=? FOR UPDATE");
                $lock->execute([$received,$received,$id]);
                $required = $lock->fetchColumn();
                $query = $db->prepare('SELECT p.hold_id AS attempt, p.captured_at, p.nonpayment_confirmed_at,p.send_state,p.gateway_payment_id,
                    h.withdrawal_requested_at,h.accepted_paid_outcome,p.captured_at < h.withdrawal_requested_at AS paid_before,
                    h.expires_at > to_timestamp(?) AS current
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
                // Отсутствие уведомления не доказывает, что деньги ещё не списаны.
                $unsent = $row['attempt'] === null || ($row['send_state'] === 'prepared'
                    && $row['gateway_payment_id'] === null && $row['captured_at'] === null);
                if ($row['withdrawal_requested_at'] === null && !$unsent && $accepted !== $required) {
                    $db->rollBack();
                    return new JsonResponse(['error' => 'paid_outcome_confirmation_required',
                        'requiredPaidOutcome' => $required], 409);
                }
                if ($row['paid_before'] && $row['accepted_paid_outcome'] === null) {
                    $db->rollBack();
                    return new JsonResponse(['error' => 'already_paid'], 409);
                }
                $db->prepare("UPDATE paid_hold_requests h SET withdrawal_requested_at=to_timestamp(?),
                    withdrawal_event_start=(e.content->>'startsAt')::timestamptz, accepted_paid_outcome=? FROM events e
                    WHERE h.event_id=e.id AND h.hold_id=? AND h.withdrawal_requested_at IS NULL")
                    ->execute([$received,$accepted === $required ? $accepted : null,$hold]);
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
