<?php

namespace App\Registration;

use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class GatewayWebhook
{
    public function receive(Request $request): Response
    {
        $secret = getenv('GATEWAY_SECRET');
        if ($secret === false || $secret === '') {
            return new Response('', 503);
        }
        $raw = $request->getContent();
        $signatures = $request->headers->all('x-gateway-signature');
        if (count($signatures) !== 1 || !hash_equals('sha256='.hash_hmac('sha256', $raw, $secret), $signatures[0])) {
            return new Response('', 403);
        }
        $event = json_decode($raw, true);
        $id = $event['id'] ?? null;
        if (!is_string($id) || !preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $id)
            || $request->headers->all('x-gateway-event-id') !== [$id] || ($event['type'] ?? null) !== 'notification'
            || !is_string($event['event'] ?? null) || !is_array($event['object'] ?? null)) {
            return new Response('', 400);
        }
        $db = new \PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
        $insert = $db->prepare('INSERT INTO gateway_notifications(event_id,payload) VALUES (?,?::jsonb) ON CONFLICT DO NOTHING');
        $insert->execute([$id, $raw]);
        if (!$insert->rowCount()) {
            $same = $db->prepare('SELECT payload=?::jsonb FROM gateway_notifications WHERE event_id=?');
            $same->execute([$raw, $id]);
            if (!$same->fetchColumn()) {
                return new Response('', 409);
            }
        }
        return new Response('', 204);
    }
}
