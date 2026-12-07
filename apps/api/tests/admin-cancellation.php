<?php

// Административная отмена бесплатной записи (REG-004, ACL-001): маршрут
// DELETE /api/v1/organizer/events/{id}/registrations/{registration} через ядро.
// Роль admin на назначенном мероприятии, свежая проверка источника ролей (60 с), граница 30 минут
// включительно по времени получения запроса, однократное освобождение места, письма и повтор.

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Kernel;
use App\Registration\FreeRegistration;
use App\Seats\SeatInventory;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'admin_cancel_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    putenv('ACCOUNT_WEB_ORIGIN=https://web.example.invalid');
    $projection = new EventProjection($db);
    $projection->migrate();
    $event = fn ($id) => [
        'id' => $id, 'published' => true, 'title' => 'Встреча '.$id, 'city' => 'Москва', 'venue' => 'Зал',
        'description' => 'Обсуждение', 'timezone' => 'Europe/Moscow', 'program' => [], 'speakers' => [],
        'startsAt' => '2100-01-01T12:00:00+03:00', 'registrationOpensAt' => '2000-01-01T12:00:00+03:00',
        'price' => '0', 'format' => 'onsite', 'hallCapacity' => 3,
    ];
    $projection->import(EventBatch::parse(json_encode([$event('assigned'), $event('foreign')], JSON_THROW_ON_ERROR)));
    $kernel = new Kernel('test', false);
    $call = static fn ($path, $method, $server = []) => $kernel->handle(Request::create(
        '/api/v1/'.$path,
        $method,
        server: $server
    ));
    $bearer = function ($email) use ($kernel, $db) {
        $send = fn ($path, $body) => $kernel->handle(Request::create(
            '/api/v1/'.$path,
            'POST',
            server: ['CONTENT_TYPE' => 'application/json'],
            content: json_encode($body)
        ));
        $creds = ['email' => $email, 'password' => 'тестовый пароль'];
        assert($send('accounts', $creds)->getStatusCode() === 202);
        $token = $db->prepare('SELECT pending_token FROM accounts WHERE email=?');
        $token->execute([$email]);
        assert($send('accounts/confirm-email', ['token' => $token->fetchColumn()])->getStatusCode() === 204);
        $reply = $send('sessions/token', $creds);
        assert($reply->getStatusCode() === 200);
        return ['HTTP_AUTHORIZATION' => 'Bearer '.json_decode($reply->getContent(), true)['access_token']];
    };
    $booker = $bearer('booker@example.invalid');
    $staff = $bearer('staff@example.invalid');
    $bookerId = (string) $db->query("SELECT id FROM accounts WHERE email='booker@example.invalid'")->fetchColumn();
    $staffId = (string) $db->query("SELECT id FROM accounts WHERE email='staff@example.invalid'")->fetchColumn();
    $register = new FreeRegistration($db);
    $register->register('assigned', $bookerId, 'pair', [
        ['name' => 'Первый', 'email' => 'first@example.invalid', 'mode' => 'hall'],
        ['name' => 'Второй', 'email' => 'second@example.invalid', 'mode' => 'hall'],
    ]);
    $register->register('foreign', $bookerId, 'other', [['name' => 'Чужой', 'email' => 'first@example.invalid', 'mode' => 'hall']]);
    $registration = function ($eventId, $email) use ($db) {
        $find = $db->prepare('SELECT r.id FROM registrations r JOIN registration_groups g ON g.id=r.group_id
            WHERE g.event_id=? AND r.email=?');
        $find->execute([$eventId, $email]);
        return $find->fetchColumn();
    };
    $first = $registration('assigned', 'first@example.invalid');
    $second = $registration('assigned', 'second@example.invalid');
    $foreign = $registration('foreign', 'first@example.invalid');
    $start = strtotime('2100-01-01T12:00:00+03:00');
    $edge = $start - 1800;
    $drop = fn ($eventId, $id, $at, $who = null) => $call(
        "organizer/events/$eventId/registrations/$id",
        'DELETE',
        ($who ?? $staff) + ['REQUEST_TIME_FLOAT' => $at]
    );
    $status = fn ($eventId, $id, $at, $who = null) => $drop($eventId, $id, $at, $who)->getStatusCode();
    $state = fn () => $db->query("SELECT
        (SELECT count(*) FROM seat_allocations WHERE event_id='assigned' AND expires_at IS NULL),
        (SELECT count(*) FROM registrations WHERE cancelled_at IS NOT NULL),
        (SELECT count(*) FROM registration_confirmations WHERE delivery_key<>'confirmation'),
        (SELECT count(*) FROM registration_confirmations WHERE delivery_key='confirmation')")->fetch(PDO::FETCH_NUM);
    $initial = [2, 0, 0, 3];
    assert($state() === $initial);

    // Без сессии, без роли, только организатор, устаревшая проверка ролей — отказ без изменений.
    assert($call("organizer/events/assigned/registrations/$first", 'DELETE')->getStatusCode() === 401);
    $preflight = $call("organizer/events/assigned/registrations/$first", 'OPTIONS', ['HTTP_ORIGIN' => 'https://web.example.invalid']);
    assert($preflight->getStatusCode() === 204 && $preflight->headers->get('Access-Control-Allow-Methods') === 'DELETE');
    assert($status('assigned', $first, $edge) === 403);
    assert(json_decode($drop('assigned', $first, $edge)->getContent(), true) === ['error' => 'forbidden']);
    $db->prepare("INSERT INTO staff_roles VALUES (?,'organizer')")->execute([$staffId]);
    $db->prepare("INSERT INTO organizer_assignments VALUES ('assigned',?)
        ON CONFLICT(event_id) DO UPDATE SET account_id=excluded.account_id")->execute([$staffId]);
    $db->exec('UPDATE organizer_source SET checked_at=now()');
    assert($status('assigned', $first, $edge) === 403);
    $db->prepare("INSERT INTO staff_roles VALUES (?,'admin')")->execute([$staffId]);
    $db->exec("UPDATE organizer_source SET checked_at=clock_timestamp()-interval '61 seconds'");
    assert($status('assigned', $first, $edge) === 403);
    $db->exec('UPDATE organizer_source SET checked_at=NULL');
    assert($status('assigned', $first, $edge) === 403);
    assert($state() === $initial);

    // Свежая проверка: роль admin действует только на назначенном мероприятии.
    $db->exec("UPDATE organizer_source SET checked_at=clock_timestamp()+interval '1 hour'");
    assert($status('foreign', $foreign, $edge) === 403);
    assert($status('assigned', $foreign, $edge) === 404);
    assert($status('assigned', '00000000-0000-0000-0000-000000000000', $edge) === 404);
    assert($status('assigned', $first, $edge, $booker) === 403);

    // Граница 30 минут включительно: на микросекунду позже — 409 без изменений.
    $late = $drop('assigned', $first, $edge + 0.000001);
    assert($late->getStatusCode() === 409 && json_decode($late->getContent(), true) === ['error' => 'cancellation_closed']);
    assert($status('assigned', $first, $edge + 1) === 409);
    assert($state() === $initial);

    // Ровно за 30 минут — 204: одно место освобождено, письма участнику и заказчику, подтверждение снято.
    $done = $drop('assigned', $first, $edge);
    assert($done->getStatusCode() === 204);
    assert($state() === [1, 1, 2, 2]);
    $row = $db->prepare("SELECT extract(epoch FROM cancelled_at)::numeric, cancellation_event_start = '2100-01-01T12:00:00+03:00'::timestamptz
        FROM registrations WHERE id=?");
    $row->execute([$first]);
    [$cancelledAt, $basis] = $row->fetch(PDO::FETCH_NUM);
    assert((float) $cancelledAt === (float) $edge && $basis === true);
    $notices = $db->prepare("SELECT delivery_key FROM registration_confirmations WHERE registration_id=? ORDER BY delivery_key");
    $notices->execute([$first]);
    assert($notices->fetchAll(PDO::FETCH_COLUMN) === ['booker@example.invalid', 'first@example.invalid']);
    $seat = $db->prepare("SELECT count(*) FROM seat_allocations WHERE event_id='assigned' AND lower(participant)=?");
    $seat->execute(['first@example.invalid']);
    assert((int) $seat->fetchColumn() === 0);

    // Повтор после границы и повтор в ту же секунду — 204 без второго освобождения и новых писем.
    assert($status('assigned', $first, $edge + 3600) === 204);
    assert($status('assigned', $first, $edge) === 204);
    assert($state() === [1, 1, 2, 2]);
    $row->execute([$first]);
    assert((float) $row->fetch(PDO::FETCH_NUM)[0] === (float) $edge);
    assert((new SeatInventory($db))->availability('assigned')['remaining'] === 2);

    // Отзыв роли admin — 403 на следующей записи, место второго участника на месте.
    $db->exec("DELETE FROM staff_roles WHERE role='admin'");
    assert($status('assigned', $second, $edge) === 403);
    assert($state() === [1, 1, 2, 2]);
    echo "Административная отмена: роль, свежесть, граница 30 минут и повтор проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
