<?php

namespace App;

use App\Content\EventProjection;
use App\Seats\SeatInventory;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

final class EventController
{
    public function catalog(Request $request): JsonResponse
    {
        $filters = [];
        foreach (array_intersect_key($request->query->all(), array_flip(['q','city','from','to','theme','seats','sort'])) as $key => $value) {
            if (!is_string($value) || str_contains($value, "\0") || !preg_match('//u', $value)) {
                return new JsonResponse(['error' => 'invalid_filter'], 400);
            }
            $value = trim($value);
            if ($value === '') {
                continue;
            }
            if (in_array($key, ['from','to'], true)) {
                if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $value, $parts)
                    || !checkdate((int)$parts[2], (int)$parts[3], (int)$parts[1])) {
                    return new JsonResponse(['error' => 'invalid_filter'], 400);
                }
            }
            if (($key === 'sort' && $value !== 'start') || ($key === 'seats' && $value !== '1')) {
                return new JsonResponse(['error' => 'invalid_filter'], 400);
            }
            $filters[$key] = $value;
        }
        $lang = $request->query->all()['lang'] ?? 'ru';
        if (!in_array($lang, ['ru','en'], true)) {
            return new JsonResponse(['error' => 'invalid_filter'], 400);
        }
        return new JsonResponse((new EventProjection())->published($filters, $lang));
    }

    public function availability(string $id): JsonResponse
    {
        $db = new \PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
        $state = (new SeatInventory($db))->availability($id);
        $headers = ['Cache-Control' => 'private, no-store'];
        if (!is_array($state)) {
            return new JsonResponse(['error' => $state ?? 'not_found'], $state === 'gone' ? 410 : 404, $headers);
        }
        return new JsonResponse(['remaining' => getenv('CONTENT_SOURCE') === 'bitrix' ? $state['remaining'] : null], 200, $headers);
    }

    public function detail(string $id, Request $request): JsonResponse
    {
        $lang = $request->query->all()['lang'] ?? 'ru';
        if (!in_array($lang, ['ru','en'], true)) {
            return new JsonResponse(['error' => 'invalid_filter'], 400);
        }
        $event = (new EventProjection())->find($id, $lang);
        if ($event === 'gone') {
            return new JsonResponse(['error' => 'gone'], 410, ['Cache-Control' => 'no-store']);
        }
        return $event === null ? new JsonResponse(['error' => 'not_found'], 404) : new JsonResponse($event);
    }
}
