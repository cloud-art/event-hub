<?php

namespace App;

use App\Content\EventProjection;
use Symfony\Component\HttpFoundation\JsonResponse;

final class EventController
{
    public function catalog(): JsonResponse
    {
        return new JsonResponse((new EventProjection())->published());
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
