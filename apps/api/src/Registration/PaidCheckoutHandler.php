<?php

namespace App\Registration;

use App\Account\AccountOrigin;
use GuzzleHttp\Client;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

/**
 * Платная ветка оформления группы (маршрут event_paid_checkout).
 *
 * Код перенесён из RegistrationController::create без изменений (refactor-api-registration-module):
 * проверка GATEWAY_*, бронь PaidHold, оплата GroupPayment и ответ checkout. Класс по-прежнему сам создаёт
 * Client, PaidHold и GroupPayment на переданном соединении и вызывает переходные статические фасады
 * AccountOrigin::allowed/browserOrigin. Внедрение зависимостей и внутренности — refactor-api-payments-module.
 *
 * Контроллер до вызова проверяет сессию, допуск, частоту, ключ и тело запроса; \InvalidArgumentException
 * (422) и \DomainException (404 not_found, иначе 409) обрабатывает он же.
 */
final class PaidCheckoutHandler
{
    /**
     * @param list<array<string, mixed>> $rows участники из тела запроса
     * @param array<string, string> $headers заголовки ответа (Cache-Control)
     */
    public function handle(Request $request, string $id, string $booker, string $key, array $rows, \PDO $db, array $headers): JsonResponse
    {
        $origin = (string) getenv('GATEWAY_PUBLIC_ORIGIN');
        $web = (string) getenv('ACCOUNT_WEB_ORIGIN');
        $gateway = (string) getenv('GATEWAY_URL');
        $secret = (string) getenv('GATEWAY_SECRET');
        if (!preg_match('~^https?://[a-zA-Z0-9.-]+(:[0-9]+)?$~D', $origin)
            || !AccountOrigin::allowed($web)
            || !preg_match('~^https?://[a-zA-Z0-9.-]+(:[0-9]+)?/?$~D', $gateway) || $secret === '') {
            return new JsonResponse(['error' => 'payment_unavailable'], 503, $headers);
        }
        $client = new Client(['base_uri' => $gateway, 'auth' => [getenv('GATEWAY_SHOP_ID') ?: 'eventhub-shop', $secret]]);
        $hold = (new PaidHold($db))->reserve($id, $booker, $key, $rows);
        $lang = $request->headers->get('Accept-Language') === 'en' ? '?lang=en' : '';
        $web = AccountOrigin::browserOrigin($request->headers->all('origin')) ?? $web;
        if ($request->headers->get('Accept') === 'application/vnd.eventhub.checkout+json') {
            $state = CheckoutState::read($db, $id, $hold, $booker, $origin);
            if ($state['status'] === 'not_started') {
                try {
                    (new GroupPayment($db, $client))->checkout($id, $hold, $web.'/me/events/'.rawurlencode($id).$lang, $origin);
                } catch (\DomainException $error) {
                    if (!in_array($error->getMessage(), ['payment_unavailable','payment_result_unknown'], true)) {
                        throw $error;
                    }
                }
                $state = CheckoutState::read($db, $id, $hold, $booker, $origin);
                if ($state['status'] === 'not_started') {
                    throw new \DomainException('payment_unavailable');
                }
            }
            return new JsonResponse(
                $state,
                $state['status'] === 'checking' ? 202 : 200,
                $headers + ['Content-Type' => 'application/vnd.eventhub.checkout+json']
            );
        }
        $url = (new GroupPayment($db, $client))->checkout($id, $hold, $web.'/me/events/'.rawurlencode($id).$lang, $origin);
        if ($url !== null) {
            $url = CheckoutState::read($db, $id, $hold, $booker, $origin)['confirmationUrl'] ?? null;
        }
        return $url === null ? new JsonResponse(['groupId' => $hold, 'status' => 'checking'], 202, $headers)
            : new JsonResponse(['groupId' => $hold, 'status' => 'awaiting_payment', 'confirmationUrl' => $url], 200, $headers);
    }
}
