<?php

namespace App\Registration;

use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Переход по ссылке на трансляцию из письма-подтверждения: страница без токена в адресе и POST с токеном.
 *
 * Получает фабрику, а не \PDO: страница и отказ без верного токена не открывают соединение с БД.
 */
final class RegistrationStreamController
{
    public function __construct(private ConnectionFactory $connections = new ConnectionFactory())
    {
    }

    public function open(Request $request): Response
    {
        $headers = ['Cache-Control' => 'private, no-store', 'Referrer-Policy' => 'no-referrer',
            'X-Robots-Tag' => 'noindex, nofollow'];
        if (!$request->isMethod('POST')) {
            $nonce = base64_encode(random_bytes(18));
            $headers['Content-Security-Policy'] = "default-src 'none'; script-src 'nonce-$nonce'; base-uri 'none'; frame-ancestors 'none'";
            return new Response(<<<HTML
                <!doctype html><html lang="ru"><meta charset="utf-8"><title>Трансляция</title>
                <form method="post"><input type="hidden" name="token"><button disabled>Перейти к трансляции</button></form>
                <script nonce="$nonce">
                const token = location.hash.slice(1);
                history.replaceState(null, '', location.pathname);
                if (/^[0-9a-f]{64}$/.test(token)) {
                    document.forms[0].elements.token.value = token;
                    document.querySelector('button').disabled = false;
                }
                </script></html>
                HTML, 200, $headers);
        }

        $token = $request->request->all()['token'] ?? null;
        if (is_string($token) && preg_match('/^[0-9a-f]{64}$/D', $token)) {
            $db = $this->connections->connection();
            $stream = $db->prepare('SELECT e.stream_url FROM registration_stream_grants t
                JOIN registrations r ON r.id=t.registration_id JOIN registration_groups g ON g.id=r.group_id
                JOIN events e ON e.id=g.event_id
                WHERE t.token_hash=? AND r.cancelled_at IS NULL AND e.stream_url IS NOT NULL');
            $stream->execute([hash('sha256', $token)]);
            if ($url = $stream->fetchColumn()) {
                return new Response('', 303, $headers + ['Location' => $url]);
            }
        }
        return new Response('Трансляция недоступна.', 404, $headers);
    }
}
