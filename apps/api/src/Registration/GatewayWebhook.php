<?php

namespace App\Registration;

use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Приём подписанного уведомления шлюза: проверка HMAC-SHA256 исходного тела, сохранение и ответ 204/409.
 *
 * Обработку выполняет отдельный процесс (eventhub:payment-notifications): шлюз ждёт 2xx за 10 секунд, поэтому
 * здесь нет медленных действий и сетевых зависимостей. Контейнер передаёт только источник соединения
 * и секрет (GatewayConfig читает GATEWAY_SECRET при запросе); соединение открывается после проверки подписи
 * и формата, как раньше (refactor-api-payments-module).
 */
final class GatewayWebhook
{
    public function __construct(private ConnectionFactory $connections, private GatewayConfig $gateway)
    {
    }

    public function receive(Request $request): Response
    {
        $secret = $this->gateway->secret();
        if ($secret === '') {
            return new Response('', 503);
        }
        $raw = $request->getContent();
        $signatures = $request->headers->all('x-gateway-signature');
        if (count($signatures) !== 1 || !hash_equals('sha256='.hash_hmac('sha256', $raw, $secret), $signatures[0])) {
            return new Response('', 403);
        }
        $event = json_decode($raw, true);
        $id = PaymentUuid::canonical($event['id'] ?? null);
        $ids = $request->headers->all('x-gateway-event-id');
        if ($id === null || count($ids) !== 1 || PaymentUuid::canonical($ids[0]) !== $id || ($event['type'] ?? null) !== 'notification'
            || !is_string($event['event'] ?? null) || !is_array($event['object'] ?? null)) {
            return new Response('', 400);
        }
        $db = $this->connections->connection();
        $insert = $db->prepare('INSERT INTO gateway_notifications(event_id,payload) VALUES (?,?::jsonb) ON CONFLICT DO NOTHING');
        $insert->execute([$id, $raw]);
        if (!$insert->rowCount()) {
            // Сравниваем исходные JSONB целиком, кроме регистра трёх UUID. Работает и для старых строк.
            $stored = 'payload';
            $incoming = 'incoming';
            $checks = [];
            foreach (['{id}' => $id,'{object,id}' => $event['object']['id'] ?? null,
                '{object,metadata,order_id}' => $event['object']['metadata']['order_id'] ?? null] as $path => $value) {
                if (PaymentUuid::canonical($value) !== null) {
                    $stored .= " #- '$path'";
                    $incoming .= " #- '$path'";
                    $checks[] = "lower(payload#>>'$path')=lower(incoming#>>'$path')";
                }
            }
            $same = $db->prepare("SELECT ($stored)=($incoming) AND ".implode(' AND ', $checks).'
                FROM gateway_notifications CROSS JOIN (SELECT ?::jsonb AS incoming) i WHERE event_id=?');
            $same->execute([$raw, $id]);
            if (!$same->fetchColumn()) {
                return new Response('', 409);
            }
        }
        return new Response('', 204);
    }
}
