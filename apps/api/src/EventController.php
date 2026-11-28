<?php

namespace App;

use App\Content\EventProjection;
use App\Seats\SeatInventory;
use Symfony\Component\HttpFoundation\JsonResponse;

final class EventController
{
    public function catalog(): JsonResponse
    {
        return new JsonResponse((new EventProjection())->published());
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

    public function detail(string $id): JsonResponse
    {
        $event = (new EventProjection())->find($id);
        if ($event === 'gone') {
            return new JsonResponse(['error' => 'gone'], 410, ['Cache-Control' => 'no-store']);
        }
        return $event === null ? new JsonResponse(['error' => 'not_found'], 404) : new JsonResponse($event);
    }
}
