<?php

namespace App\Account;

use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * ПЕРЕХОДНЫЙ статический фасад проверки сессии — только для OrganizerController: модуль Organizer переводит
 * отложенный change refactor-api-organizer-module, который и удалит фасад. Новые вызовы не добавлять.
 * Делегирует сервису SessionGuard с той же сигнатурой handle; каждый вызов получает собственное соединение
 * из фабрики, как и до переноса. Остальные контроллеры получают SessionGuard через конструктор
 * (последний переведённый — HoldWithdrawalController, refactor-api-payments-module).
 */
final class VerifiedSession
{
    /**
     * @template T of Response
     * @param callable(\PDO, array): T $action
     * @return T|JsonResponse
     */
    public static function handle(Request $request, string $methods, string $allowedHeaders, callable $action): Response
    {
        $guard = new SessionGuard(new ConnectionFactory(), new AccountOrigin(new AccountConfig()));
        return $guard->handle($request, $methods, $allowedHeaders, $action);
    }
}
