<?php

namespace App\Registration;

use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

final class RegistrationController
{
    public function authenticated(Request $request, string $id): JsonResponse
    {
        $request->attributes->remove('verified_booker_id');
        $request->attributes->remove('registration_allowed');
        $origin = getenv('ACCOUNT_WEB_ORIGIN');
        $sameSite = $origin && preg_match('~^https://[a-zA-Z0-9.-]+(:[0-9]+)?$~D', $origin)
            && $request->headers->all('origin') === [$origin];
        $headers = ['Cache-Control' => 'private, no-store', 'Vary' => 'Origin'];
        if ($sameSite) $headers += ['Access-Control-Allow-Origin' => $origin, 'Access-Control-Allow-Credentials' => 'true'];
        if ($request->isMethod('OPTIONS')) {
            return new JsonResponse(null, $sameSite ? 204 : 403, $headers + ['Access-Control-Allow-Methods' => 'GET, POST',
                'Access-Control-Allow-Headers' => 'Content-Type, Idempotency-Key, Authorization']);
        }
        $auth = $request->headers->get('Authorization');
        $cookie = $request->cookies->get('__Host-eventhub');
        if ($auth !== null) {
            if (!preg_match('/^Bearer ([a-f0-9]{64})$/iD', $auth, $m)) return new JsonResponse(['error' => 'authentication_required'], 401, $headers);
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
        if ($account = $query->fetch(\PDO::FETCH_ASSOC)) {
            $booker = (string) $account['id'];
            $request->attributes->set('verified_booker_id', $booker);
            $allowed = getenv('CONTENT_SOURCE') === 'bitrix' && (new RegistrationFlags($db))->allowed($booker, $account['email']);
            $request->attributes->set('registration_allowed', $allowed);
            if ($request->isMethodSafe()) {
                if (!$allowed) return new JsonResponse(['available' => false], 403, $headers);
                $terms = $db->prepare("SELECT content->>'format' FROM events WHERE id=?
                    AND free_registration_open(published, content, statement_timestamp())");
                $terms->execute([$id]);
                $format = $terms->fetchColumn();
                return new JsonResponse(['available' => in_array($format, ['onsite','online','hybrid'], true), 'format' => $format ?: null], 200, $headers);
            }
            if ($allowed && ($wait = (new RegistrationRateLimit($db))->consume($booker)) > 0) {
                return new JsonResponse(['error' => 'rate_limited'], 429, $headers + [
                    'Retry-After' => (string) $wait, 'Access-Control-Expose-Headers' => 'Retry-After',
                ]);
            }
        }
        $response = $this->create($request, $id);
        $response->headers->add($headers);
        return $response;
    }

    public function create(Request $request, string $id): JsonResponse
    {
        $headers = ['Cache-Control' => 'private, no-store'];
        // Эти атрибуты устанавливает только сервер после проверки сессии и допуска.
        $booker = $request->attributes->get('verified_booker_id');
        if (!is_string($booker) || $booker === '') return new JsonResponse(['error' => 'authentication_required'], 401, $headers);
        if ($request->attributes->get('registration_allowed') !== true || getenv('CONTENT_SOURCE') !== 'bitrix') {
            return new JsonResponse(['error' => 'registration_unavailable'], 403, $headers);
        }
        $key = $request->headers->get('Idempotency-Key', '');
        if (!preg_match('/^[!-~]{1,200}$/D', $key)) return new JsonResponse(['error' => 'invalid_key'], 400, $headers);
        if ($request->getContentTypeFormat() !== 'json') return new JsonResponse(['error' => 'json_required'], 415, $headers);
        try {
            $body = json_decode($request->getContent(), false, 16, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return new JsonResponse(['error' => 'invalid_json'], 400, $headers);
        }
        if (!$body instanceof \stdClass || array_keys(get_object_vars($body)) !== ['participants'] || !is_array($body->participants)) {
            return new JsonResponse(['error' => 'invalid_participants'], 422, $headers);
        }
        $rows = [];
        foreach ($body->participants as $row) {
            if (!$row instanceof \stdClass || array_diff(array_keys(get_object_vars($row)), ['name', 'email', 'mode'])
                || !is_string($row->name ?? null) || str_contains($row->name, "\0")) {
                return new JsonResponse(['error' => 'invalid_participants'], 422, $headers);
            }
            $rows[] = (array) $row;
        }
        try {
            $db = new \PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
            $group = (new FreeRegistration($db))->register($id, $booker, $key, $rows);
            return new JsonResponse(['groupId' => $group, 'status' => 'confirmed'], 200, $headers);
        } catch (\InvalidArgumentException) {
            return new JsonResponse(['error' => 'invalid_participants'], 422, $headers);
        } catch (\DomainException $error) {
            return new JsonResponse(['error' => $error->getMessage()], $error->getMessage() === 'not_found' ? 404 : 409, $headers);
        }
    }
}
