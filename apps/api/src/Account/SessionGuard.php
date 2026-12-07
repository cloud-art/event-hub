<?php

namespace App\Account;

use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Проверка сессии защищённого маршрута: Origin и CORS, Bearer-токен или cookie __Host-eventhub.
 *
 * Сессия читается на общем соединении фабрики, которое затем получает $action: операция может
 * открыть транзакцию на том же соединении. Соединение открывается только после разбора
 * заголовков, поэтому OPTIONS и отказы 401/403 до проверки сессии от БД не зависят.
 * Непереведённый OrganizerController вызывает сервис через переходный фасад VerifiedSession::handle.
 */
final class SessionGuard
{
    public function __construct(private ConnectionFactory $connections, private AccountOrigin $origins)
    {
    }

    /**
     * @template T of Response
     * @param callable(\PDO, array): T $action
     * @return T|JsonResponse
     */
    public function handle(Request $request, string $methods, string $allowedHeaders, callable $action): Response
    {
        $origin = $this->origins->forBrowser($request->headers->all('origin'));
        $sameSite = $origin !== null;
        $headers = ['Cache-Control' => 'private, no-store', 'Vary' => 'Origin'];
        if ($sameSite) {
            $headers += ['Access-Control-Allow-Origin' => $origin, 'Access-Control-Allow-Credentials' => 'true'];
        }
        if ($request->isMethod('OPTIONS')) {
            return new JsonResponse(null, $sameSite ? 204 : 403, $headers + ['Access-Control-Allow-Methods' => $methods,
                'Access-Control-Allow-Headers' => $allowedHeaders]);
        }
        $auth = $request->headers->get('Authorization');
        $cookie = $request->cookies->get('__Host-eventhub');
        if ($auth !== null) {
            if (!preg_match('/^Bearer ([a-f0-9]{64})$/iD', $auth, $m)) {
                return new JsonResponse(['error' => 'authentication_required'], 401, $headers);
            }
            $secret = $m[1];
            $condition = "s.client='token' AND s.access_hash=? AND s.access_until > clock_timestamp()";
        } elseif (is_string($cookie) && preg_match('/^[a-f0-9]{64}$/D', $cookie)) {
            if (!$sameSite) {
                return new JsonResponse(['error' => 'forbidden_origin'], 403, $headers);
            }
            $secret = $cookie;
            $condition = "s.client='browser' AND s.refresh_hash=?";
        } else {
            return new JsonResponse(['error' => 'authentication_required'], 401, $headers);
        }
        $db = $this->connections->connection();
        $query = $db->prepare("SELECT a.id,a.email FROM account_sessions s JOIN accounts a ON a.id=s.account_id
            WHERE $condition AND s.expires_at > clock_timestamp() AND a.verified_at IS NOT NULL");
        $query->execute([hash('sha256', $secret)]);
        $account = $query->fetch(\PDO::FETCH_ASSOC);
        $response = $account ? $action($db, $account) : new JsonResponse(['error' => 'authentication_required'], 401);
        $response->headers->add($headers);
        return $response;
    }
}
