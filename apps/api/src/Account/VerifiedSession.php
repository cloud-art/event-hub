<?php

namespace App\Account;

use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class VerifiedSession
{
    /**
     * @template T of Response
     * @param callable(\PDO, array): T $action
     * @return T|JsonResponse
     */
    public static function handle(Request $request, string $methods, string $allowedHeaders, callable $action): Response
    {
        $origin = AccountOrigin::browserOrigin($request->headers->all('origin'));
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
        $db = new \PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
        $query = $db->prepare("SELECT a.id,a.email FROM account_sessions s JOIN accounts a ON a.id=s.account_id
            WHERE $condition AND s.expires_at > clock_timestamp() AND a.verified_at IS NOT NULL");
        $query->execute([hash('sha256', $secret)]);
        $account = $query->fetch(\PDO::FETCH_ASSOC);
        $response = $account ? $action($db, $account) : new JsonResponse(['error' => 'authentication_required'], 401);
        $response->headers->add($headers);
        return $response;
    }
}
