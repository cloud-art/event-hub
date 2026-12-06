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
    $invalidate = static function (string $generation) use ($db): void {
        [$version, $previous] = explode('|', $generation, 2);
        $db->prepare("UPDATE organizer_source SET checked_at=NULL
            WHERE singleton AND version=? AND checked_at=NULLIF(?, '')::timestamptz")->execute([$version, $previous]);
    };
    if (($argv[1] ?? null) === '--invalidate') {
        $invalidate($argv[2]);
        exit(0);
    }
    // Блокировка сеанса охватывает чтение источника и импорт; снимается при выходе.
    if (!$db->query("SELECT pg_try_advisory_lock(hashtextextended('eventhub.bitrix.sync', 0))")->fetchColumn()) {
        exit(2);
    }
    $stage = 'проверка поколения';
    [$version, $previous, $now] = $db->query('SELECT version, checked_at, clock_timestamp() FROM organizer_source WHERE singleton')->fetch(PDO::FETCH_NUM)
        ?: throw new RuntimeException();
    $observed = "$version|$previous";
    if (($argv[1] ?? null) === '--clock') {
        echo "$observed|$now";
        exit(0);
    }
    if (($argv[1] ?? null) === '--import') {
        [$version, $previous, $checkedAt] = explode('|', $argv[2], 3);
        if ($observed !== "$version|$previous") {
            exit(2);
        }
    } else {
        $checkedAt = $now;
    }
    $generation = $observed;
    $stage = 'чтение источника';
    $body = @file_get_contents(getenv('BITRIX_EXPORT_URL') ?: 'http://export:8090/events', false, stream_context_create([
        'http' => ['timeout' => 15, 'follow_location' => 0],
    ]));
    if ($body === false) {
        throw new RuntimeException();
    }
    $stage = 'проверка партии';
    $events = EventBatch::parse($body, fullBitrix: true, emptyVersion: $emptyVersion);
    $stage = 'запись партии';
    if (!(new EventProjection($db))->import($events, $checkedAt, $emptyVersion)) {
        fprintf(STDERR, "Снимок не новее принятого поколения.\n");
        exit(3);
    }
    unset($generation);
    // Публикуем только подтверждённое поколение; читатель фиксирует его ДО запроса часов.
    if ($events) {
        $path = '/tmp/bitrix-sync-generation';
        $tmp = tempnam(dirname($path), 'bitrix-generation-');
        if (!$tmp || file_put_contents($tmp, reset($events)['assignmentVersion'].'|'.$checkedAt) === false
            || !rename($tmp, $path)) {
            throw new RuntimeException();
        }
    }
    file_put_contents('/tmp/bitrix-sync-last-success', gmdate('c'), LOCK_EX);
    printf("Импортировано мероприятий: %d\n", count($events));
} catch (Throwable $error) {
    if (isset($generation, $invalidate)) {
        $invalidate($generation);
    }
    fprintf(STDERR, "Ошибка синхронизации: %s (%s).\n", $stage, $error::class);
    exit(1);
}
