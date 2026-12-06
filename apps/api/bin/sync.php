<?php

use App\Content\EventBatch;
use App\Content\EventProjection;

require dirname(__DIR__).'/vendor/autoload.php';
$stage = 'соединение с PostgreSQL';
try {
    if (getenv('CONTENT_SOURCE') !== 'bitrix') {
        throw new LogicException();
    }
    $db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
    if (($argv[1] ?? null) === '--clock') {
        echo $db->query('SELECT clock_timestamp()')->fetchColumn();
        exit(0);
    }
    if (($argv[1] ?? null) === '--invalidate') {
        $db->prepare('UPDATE organizer_source SET checked_at=NULL WHERE checked_at<=?')->execute([$argv[2]]);
        exit(0);
    }
    // Блокировка сеанса охватывает чтение источника и импорт; снимается при выходе.
    if (!$db->query("SELECT pg_try_advisory_lock(hashtextextended('eventhub.bitrix.sync', 0))")->fetchColumn()) {
        exit(2);
    }
    $stage = 'чтение источника';
    $checkedAt = ($argv[1] ?? null) === '--import' ? $argv[2] : $db->query('SELECT clock_timestamp()')->fetchColumn();
    $body = @file_get_contents(getenv('BITRIX_EXPORT_URL') ?: 'http://export:8090/events', false, stream_context_create([
        'http' => ['timeout' => 15, 'follow_location' => 0],
    ]));
    if ($body === false) {
        throw new RuntimeException();
    }
    $stage = 'проверка партии';
    $events = EventBatch::parse($body);
    $stage = 'запись партии';
    (new EventProjection($db))->import($events, $checkedAt);
    file_put_contents('/tmp/bitrix-sync-last-success', gmdate('c'), LOCK_EX);
    printf("Импортировано мероприятий: %d\n", count($events));
} catch (Throwable $error) {
    if (isset($checkedAt, $db)) {
        $db->prepare('UPDATE organizer_source SET checked_at=NULL WHERE checked_at<=?')->execute([$checkedAt]);
    }
    fprintf(STDERR, "Ошибка синхронизации: %s (%s).\n", $stage, $error::class);
    exit(1);
}
