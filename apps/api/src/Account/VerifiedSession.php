<?php

namespace App\Account;

use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Переходный статический фасад проверки сессии для модулей, ещё не переведённых на контейнер
 * (OrganizerController, HoldWithdrawalController). Делегирует сервису SessionGuard с той же сигнатурой handle;
 * каждый вызов получает собственное соединение из фабрики, как и до переноса.
 * Новый код получает SessionGuard через конструктор. Фасад удаляет refactor-api-payments-module.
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
