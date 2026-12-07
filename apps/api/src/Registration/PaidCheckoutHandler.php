<?php

namespace App\Registration;

use App\Account\AccountConfig;
use App\Account\AccountOrigin;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

/**
 * Платная ветка оформления группы (маршрут event_paid_checkout): проверка GATEWAY_*, бронь, оплата и ответ checkout.
 *
 * Код перенесён из RegistrationController::create (refactor-api-registration-module); зависимости внедряет контейнер
 * (refactor-api-payments-module): PaidHold, GroupPayment и CheckoutState — ленивые сервисы на общем соединении
 * ConnectionFactory, том же, что SessionGuard передал контроллеру; клиент шлюза создаётся только при первом
 * обращении GroupPayment к шлюзу, то есть после проверки конфигурации. Порядок операций, ответы и внешний вызов
 * вне транзакции инвентаря (GroupPayment::send после фиксации брони) не изменились.
 *
 * Контроллер до вызова проверяет сессию, допуск, частоту, ключ и тело запроса; \InvalidArgumentException
 * (422) и \DomainException (404 not_found, иначе 409) обрабатывает он же.
 */
final class PaidCheckoutHandler
{
    public function __construct(
        private PaidHold $holds,
        private GroupPayment $payments,
        private CheckoutState $checkout,
        private AccountOrigin $origins,
        private AccountConfig $account,
        private GatewayConfig $gateway,
    ) {
    }

    /**
     * @param list<array<string, mixed>> $rows участники из тела запроса
     * @param array<string, string> $headers заголовки ответа (Cache-Control)
     */
    public function handle(Request $request, string $id, string $booker, string $key, array $rows, array $headers): JsonResponse
    {
        $origin = $this->gateway->publicOrigin();
        $web = $this->account->webOrigin();
        $gateway = $this->gateway->url();
        $secret = $this->gateway->secret();
        if (!preg_match('~^https?://[a-zA-Z0-9.-]+(:[0-9]+)?$~D', $origin)
            || !$this->origins->permits($web)
            || !preg_match('~^https?://[a-zA-Z0-9.-]+(:[0-9]+)?/?$~D', $gateway) || $secret === '') {
            return new JsonResponse(['error' => 'payment_unavailable'], 503, $headers);
        }
        $hold = $this->holds->reserve($id, $booker, $key, $rows);
        $lang = $request->headers->get('Accept-Language') === 'en' ? '?lang=en' : '';
        $web = $this->origins->forBrowser($request->headers->all('origin')) ?? $web;
        if ($request->headers->get('Accept') === 'application/vnd.eventhub.checkout+json') {
            $state = $this->checkout->read($id, $hold, $booker, $origin);
            if ($state['status'] === 'not_started') {
                try {
                    $this->payments->checkout($id, $hold, $web.'/me/events/'.rawurlencode($id).$lang, $origin);
                } catch (\DomainException $error) {
                    if (!in_array($error->getMessage(), ['payment_unavailable','payment_result_unknown'], true)) {
                        throw $error;
                    }
                }
                $state = $this->checkout->read($id, $hold, $booker, $origin);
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
        $url = $this->payments->checkout($id, $hold, $web.'/me/events/'.rawurlencode($id).$lang, $origin);
        if ($url !== null) {
            $url = $this->checkout->read($id, $hold, $booker, $origin)['confirmationUrl'] ?? null;
        }
        return $url === null ? new JsonResponse(['groupId' => $hold, 'status' => 'checking'], 202, $headers)
            : new JsonResponse(['groupId' => $hold, 'status' => 'awaiting_payment', 'confirmationUrl' => $url], 200, $headers);
    }
}
