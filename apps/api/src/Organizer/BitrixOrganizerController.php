<?php

namespace App\Organizer;

use Symfony\Component\HttpFoundation\{JsonResponse, Request};

final class BitrixOrganizerController
{
    public function read(Request $request, string $id): JsonResponse
    {
        $token = getenv('BITRIX_STATUS_TOKEN');
        $headers = ['Cache-Control' => 'private, no-store'];
        if (!$token || !hash_equals('Bearer '.$token, (string)$request->headers->get('Authorization'))) {
            return new JsonResponse(null, 403, $headers);
        }
        $db = new \PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
        $query = $db->prepare("SELECT a.id FROM bitrix_staff_links l JOIN accounts a ON a.id=l.account_id
            JOIN staff_roles r ON r.account_id=a.id AND r.role='organizer'
            WHERE l.bitrix_user_id=? AND a.verified_at IS NOT NULL");
        $query->execute([$id]);
        $account = $query->fetchColumn();
        return $account === false ? new JsonResponse(null, 403, $headers)
            : new JsonResponse(['accountId' => (string)$account], 200, $headers);
    }
}
