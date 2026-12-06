<?php

namespace App\Organizer;

use App\Account\VerifiedSession;
use Symfony\Component\HttpFoundation\{JsonResponse,Request,Response};

final class OrganizerController
{
    public function handle(Request $request, string $operation, ?string $id = null, ?string $job = null): Response
    {
        try {
            return VerifiedSession::handle(
                $request,
                $operation === 'create' ? 'POST' : 'GET',
                'Authorization',
                static function ($db, $account) use ($request, $operation, $id, $job) {
                    $user = (int)$account['id'];
                    $service = new Participants($db);
                    if ($operation === 'navigation' || $operation === 'events') {
                        $role = $db->prepare("SELECT FROM staff_roles,organizer_source WHERE account_id=? AND checked_at>clock_timestamp()-interval '60 seconds'");
                        $role->execute([$user]);
                        $allowed = $role->fetch() !== false;
                        if ($operation === 'navigation') {
                            return new JsonResponse(['organizer' => $allowed,'identity' => ['email' => $account['email']]]);
                        }
                        if ($allowed) {
                            return new JsonResponse(['events' => $service->events($user, null, $request->headers->get('Accept-Language') === 'en' ? 'en' : 'ru')]);
                        }
                        $service->audit($user, $id, $job, 'events.denied');
                        return new JsonResponse(['error' => 'forbidden'], 403);
                    }
                    $events = $service->events($user, $id);
                    if (!$events) {
                        $service->audit($user, $id, $job, $operation.'.denied');
                        return new JsonResponse(['error' => 'forbidden'], 403);
                    }
                    $cancelled = $request->query->get('includeCancelled', '0');
                    $offset = filter_var($request->query->get('offset', '0'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 0]]);
                    if (!in_array($cancelled, ['0','1'], true) || $offset === false) {
                        return new JsonResponse(['error' => 'invalid_filter'], 400);
                    }
                    $search = null;
                    if ($operation === 'participants' || $operation === 'create') {
                        $search = $request->query->all()['q'] ?? '';
                        if (!is_string($search) || str_contains($search, "\0") || preg_match('//u', $search) !== 1) {
                            return new JsonResponse(['error' => 'invalid_filter'], 400);
                        }
                        $search = trim($search);
                        if ($search === '') {
                            $search = null;
                        }
                    }
                    if ($operation === 'participants') {
                        $page = $service->page($id, $cancelled === '1', $offset, $search);
                        if (!$service->events($user, $id)) {
                            $service->audit($user, $id, $job, 'participants.denied');
                            return new JsonResponse(['error' => 'forbidden'], 403);
                        }
                        return new JsonResponse($page);
                    }
                    if ($operation === 'create') {
                        $query = $db->prepare('INSERT INTO participant_exports(event_id,account_id,include_cancelled,search_query) VALUES (?,?,?,?) RETURNING id,state');
                        $query->execute([$id,$user,$cancelled === '1' ? 'true' : 'false',$search]);
                        return new JsonResponse($query->fetch(\PDO::FETCH_ASSOC), 202);
                    }
                    $cols = $operation === 'file' ? 'id,state,csv' : 'id,state';
                    $query = $db->prepare("SELECT $cols FROM participant_exports WHERE id=? AND event_id=? AND account_id=?");
                    $query->execute([$job,$id,$user]);
                    $row = $query->fetch(\PDO::FETCH_ASSOC);
                    if (!$row) {
                        $service->audit($user, $id, $job, $operation.'.denied');
                        return new JsonResponse(['error' => 'not_found'], 404);
                    }
                    if ($operation === 'status') {
                        return new JsonResponse($row);
                    }
                    if ($row['state'] !== 'ready') {
                        $service->audit($user, $id, $job, 'file.unavailable');
                        return new JsonResponse(['error' => 'unavailable'], 409);
                    }
                    if (!$service->events($user, $id)) {
                        $service->audit($user, $id, $job, 'file.denied');
                        return new JsonResponse(['error' => 'forbidden'], 403);
                    }
                    $service->audit($user, $id, $job, 'file.issued');
                    return new Response($row['csv'], 200, ['Content-Type' => 'text/csv; charset=utf-8',
                        'Content-Disposition' => 'attachment; filename="participants.csv"','X-Content-Type-Options' => 'nosniff']);
                }
            );
        } catch (\PDOException $error) {
            error_log('Ошибка проверки доступа к участникам: '.$error->getCode());
            return new JsonResponse(['error' => 'unavailable'], 503, ['Cache-Control' => 'private, no-store']);
        }
    }
}
