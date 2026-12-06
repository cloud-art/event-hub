<?php

namespace App\Content;

use Symfony\Component\HttpFoundation\{JsonResponse,Request};

final class ImportStatusController
{
    public function read(Request $request, string $id): JsonResponse
    {
        $token = getenv('BITRIX_STATUS_TOKEN');
        $headers = ['Cache-Control' => 'private, no-store'];
        if (!$token || !hash_equals('Bearer '.$token, (string)$request->headers->get('Authorization'))) {
            return new JsonResponse(null, 403, $headers);
        }
        $db = new \PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
        $read = $db->prepare('SELECT revision FROM bitrix_import_receipts WHERE event_id=?');
        $read->execute([$id]);
        $revision = $read->fetchColumn();
        return new JsonResponse(['revision' => $revision === false ? null : $revision], 200, $headers);
    }
}
