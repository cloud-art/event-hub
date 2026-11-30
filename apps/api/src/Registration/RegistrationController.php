<?php

namespace App\Registration;

use App\Account\VerifiedSession;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

final class RegistrationController
{
    public function authenticated(Request $request, string $id): JsonResponse
    {
        $request->attributes->remove('verified_booker_id');
        $request->attributes->remove('registration_allowed');
        return VerifiedSession::handle($request, 'GET, POST', 'Content-Type, Idempotency-Key, Authorization', function ($db, $account) use ($request, $id) {
            $booker = (string) $account['id'];
            $request->attributes->set('verified_booker_id', $booker);
            $allowed = getenv('CONTENT_SOURCE') === 'bitrix' && (new RegistrationFlags($db))->allowed($booker, $account['email']);
            $request->attributes->set('registration_allowed', $allowed);
            if ($request->isMethodSafe()) {
                if (!$allowed) return new JsonResponse(['available' => false], 403);
                $terms = $db->prepare("SELECT content->>'format' FROM events WHERE id=?
                    AND free_registration_open(published, content, statement_timestamp())");
                $terms->execute([$id]);
                $format = $terms->fetchColumn();
                return new JsonResponse(['available' => in_array($format, ['onsite','online','hybrid'], true), 'format' => $format ?: null]);
            }
            if ($allowed && ($wait = (new RegistrationRateLimit($db))->consume($booker)) > 0) {
                return new JsonResponse(['error' => 'rate_limited'], 429, [
                    'Retry-After' => (string) $wait, 'Access-Control-Expose-Headers' => 'Retry-After',
                ]);
            }
            return $this->create($request, $id);
        });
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
