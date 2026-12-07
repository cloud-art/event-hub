<?php

namespace App\Registration;

use App\Account\AccountConfig;
use App\Account\AccountOrigin;
use App\Account\SessionGuard;
use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

/**
 * Допуск к записи, бесплатная запись группы и вход в платный checkout.
 *
 * Контейнер передаёт сессию SessionGuard, фабрику соединения и сервисы модуля (флаги, частота,
 * бесплатная запись — ленивые, см. config/services.yaml): соединение открывается только после
 * проверки заголовков, а сессия, допуск и операция используют одно соединение фабрики.
 * Без аргументов (прямой вызов из тестов) класс, как до переноса, создаёт сессию с собственной
 * фабрикой на каждый вызов, а сервисы модуля — на соединении, полученном операцией.
 * Платная ветка — PaidCheckoutHandler (без изменений кода; её внедрение — refactor-api-payments-module).
 */
final class RegistrationController
{
    public function __construct(
        private ?SessionGuard $sessions = null,
        private ?ConnectionFactory $connections = null,
        private ?RegistrationFlags $flags = null,
        private ?RegistrationRateLimit $rateLimit = null,
        private ?FreeRegistration $registrations = null,
        private ?PaidCheckoutHandler $paidCheckout = null,
    ) {
    }

    public function authenticated(Request $request, string $id): JsonResponse
    {
        $request->attributes->remove('verified_booker_id');
        $request->attributes->remove('registration_allowed');
        $paid = $request->attributes->get('_route') === 'event_paid_checkout';
        $response = $this->sessions()->handle($request, $paid ? 'POST' : 'GET, POST', 'Content-Type, Idempotency-Key, Authorization', function ($db, $account) use ($request, $id, $paid) {
            $booker = (string) $account['id'];
            $request->attributes->set('verified_booker_id', $booker);
            $flags = $this->flags ?? new RegistrationFlags($db);
            if ($request->isMethodSafe()) {
                if (getenv('CONTENT_SOURCE') !== 'bitrix') {
                    return new JsonResponse(['available' => false], 403);
                }
                $terms = $db->prepare("SELECT content->>'format' AS format,
                    (content->>'price')::numeric > 0 AS paid, CASE WHEN published THEN CASE
                        WHEN (content->>'registrationOpensAt')::timestamptz > statement_timestamp() THEN 'not_open_yet'
                        WHEN (content->>'startsAt')::timestamptz <= statement_timestamp() + CASE
                            WHEN (content->>'price')::numeric > 0 THEN interval '15 minutes' ELSE interval '0' END THEN 'closed'
                        END END AS reason,
                    trunc((content->>'price')::numeric, 2)::text AS price,
                    paid_hold_open(published, content, statement_timestamp())
                        AND (content->>'price')::numeric = trunc((content->>'price')::numeric, 2)
                        AND (content->>'price')::numeric < 1000000000 AS paid_open,
                    free_registration_open(published, content, statement_timestamp()) AS free_open
                    FROM events WHERE id=?");
                $terms->execute([$id]);
                $event = $terms->fetch();
                $isPaid = (bool) ($event['paid'] ?? false);
                if (!$flags->allowed($booker, $account['email'], $isPaid)) {
                    return new JsonResponse(['available' => false], 403);
                }
                $format = ($event[$isPaid ? 'paid_open' : 'free_open'] ?? false) ? $event['format'] : null;
                $available = in_array($format, ['onsite','online','hybrid'], true);
                return new JsonResponse(['available' => $available, 'format' => $format ?: null]
                    + ($available ? ['bookerEmail' => $account['email']] : [])
                    + (!$available && isset($event['reason']) ? ['reason' => $event['reason']] : [])
                    + ($isPaid && $available ? ['kind' => 'paid', 'price' => $event['price']] : []));
            }
            $allowed = getenv('CONTENT_SOURCE') === 'bitrix' && $flags->allowed($booker, $account['email'], $paid);
            $request->attributes->set('registration_allowed', $allowed);
            if ($allowed && ($wait = ($this->rateLimit ?? new RegistrationRateLimit($db))->consume($booker)) > 0) {
                return new JsonResponse(['error' => 'rate_limited'], 429, [
                    'Retry-After' => (string) $wait, 'Access-Control-Expose-Headers' => 'Retry-After',
                ]);
            }
            return $this->create($request, $id, $paid, $db);
        });
        if ($paid) {
            $response->setVary('Accept', false);
        }
        return $response;
    }

    public function create(Request $request, string $id, bool $paid = false, ?\PDO $db = null): JsonResponse
    {
        $headers = ['Cache-Control' => 'private, no-store'];
        // Эти атрибуты устанавливает только сервер после проверки сессии и допуска.
        $booker = $request->attributes->get('verified_booker_id');
        if (!is_string($booker) || $booker === '') {
            return new JsonResponse(['error' => 'authentication_required'], 401, $headers);
        }
        if ($request->attributes->get('registration_allowed') !== true || getenv('CONTENT_SOURCE') !== 'bitrix') {
            return new JsonResponse(['error' => 'registration_unavailable'], 403, $headers);
        }
        $key = $request->headers->get('Idempotency-Key', '');
        if (!preg_match('/^[!-~]{1,200}$/D', $key)) {
            return new JsonResponse(['error' => 'invalid_key'], 400, $headers);
        }
        if ($request->getContentTypeFormat() !== 'json') {
            return new JsonResponse(['error' => 'json_required'], 415, $headers);
        }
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
            $db ??= ($this->connections ?? new ConnectionFactory())->connection();
            if ($paid) {
                return $this->paidCheckout()->handle($request, $id, $booker, $key, $rows, $db, $headers);
            }
            $group = ($this->registrations ?? new FreeRegistration($db))->register($id, $booker, $key, $rows);
            return new JsonResponse(['groupId' => $group, 'status' => 'confirmed'], 200, $headers);
        } catch (\InvalidArgumentException) {
            return new JsonResponse(['error' => 'invalid_participants'], 422, $headers);
        } catch (\DomainException $error) {
            return new JsonResponse(['error' => $error->getMessage()], $error->getMessage() === 'not_found' ? 404 : 409, $headers);
        }
    }

    private function sessions(): SessionGuard
    {
        return $this->sessions ?? new SessionGuard(new ConnectionFactory(), new AccountOrigin(new AccountConfig()));
    }

    private function paidCheckout(): PaidCheckoutHandler
    {
        return $this->paidCheckout ?? new PaidCheckoutHandler();
    }
}
