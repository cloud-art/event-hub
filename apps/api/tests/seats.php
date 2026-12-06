<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\EventController;
use App\Seats\SeatInventory;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$inventory = new SeatInventory($db);
$id = 'print-studio';
if (($argv[1] ?? '') === 'worker') {
    echo $inventory->allocate($id, $argv[2], [$argv[2].'1' => 'hall', $argv[2].'2' => 'hall'], false);
    exit;
}
$batch = EventBatch::parse(file_get_contents('http://export:8090/events'));
assert($batch[$id]['format'] === 'hybrid' && $batch['city-archive']['format'] === 'onsite');
assert($batch['draft-session']['published'] === false);
$old = $batch[$id];
unset($old['format']);
assert(!isset(EventBatch::parse(json_encode([$old]))[$id]['format']));
$schema = 'seat_test_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema -c statement_timeout=8000");
    $projection = new EventProjection($db);
    $projection->migrate();
    $projection->import($batch);
    $projection->import([['id' => 'unknown-capacity', 'hallCapacity' => null] + $batch['city-archive']]);
    $project = function (int $capacity) use (&$batch, $id, $projection) {
        $batch[$id]['hallCapacity'] = $capacity;
        $projection->import($batch);
    };
    $remaining = fn () => $inventory->availability($id)['remaining'];
    $project(3);
    assert($inventory->allocate($id, 'mixed', ['Mixed@example.invalid' => 'online'], false) === 'allocated');
    $db->beginTransaction();
    assert($inventory->recoverInTransaction($id, 'late', ['MIXED@EXAMPLE.INVALID' => 'online'], '1') === 'duplicate');
    assert($inventory->recoverInTransaction($id, 'late', ['Other@example.invalid' => 'online','other@example.invalid' => 'hall'], '1') === 'duplicate');
    $db->commit();
    assert($inventory->release($id, 'mixed', 'mixed@EXAMPLE.INVALID'));
    assert($inventory->allocate($id, 'first', ['a' => 'hall'], false) === 'allocated');
    assert($inventory->allocate($id, 'hold', ['b' => 'hall'], true) === 'allocated');
    $projection->import($batch);
    assert($remaining() === 1);
    assert($inventory->confirm($id, 'hold', 'b') && $remaining() === 1);
    assert($inventory->release($id, 'hold', 'b') && $remaining() === 2);
    assert($inventory->allocate($id, 'expiring', ['c' => 'hall'], true) === 'allocated');
    assert($db->query("SELECT expires_at BETWEEN now() + interval '14 minutes 59 seconds' AND now() + interval '15 minutes' FROM seat_allocations WHERE participant='c'")->fetchColumn());
    $db->exec("UPDATE seat_allocations SET expires_at=now() WHERE participant='c'");
    assert($remaining() === 2 && !$inventory->confirm($id, 'expiring', 'c'));
    $project(0);
    assert($remaining() === 0 && $inventory->availability($id)['overCapacity']);
    assert($inventory->allocate($id, 'virtual', ['d' => 'online'], false) === 'allocated');
    assert($inventory->allocate($id, 'full', ['e' => 'hall'], false) === 'insufficient');
    assert($inventory->release($id, 'first', 'a') && !$inventory->availability($id)['overCapacity']);
    assert($inventory->availability('city-archive')['remaining'] === 20);
    assert($inventory->availability('unknown-capacity')['remaining'] === null);
    $controller = new EventController();
    $read = fn ($id) => $controller->availability($id);
    putenv('CONTENT_SOURCE=bitrix');
    assert($read($id)->getContent() === '{"remaining":0}');
    assert($read('unknown-capacity')->getContent() === '{"remaining":null}');
    putenv('CONTENT_SOURCE=mock');
    assert($read($id)->getContent() === '{"remaining":null}');
    putenv('CONTENT_SOURCE=bitrix');
    assert($read('draft-session')->getStatusCode() === 404 && $read('unknown')->getStatusCode() === 404);
    $batch[$id]['published'] = false;
    $projection->import($batch);
    assert($read($id)->getStatusCode() === 410);
    $batch[$id]['published'] = true;
    $project(4);

    // Пока импорт удерживает строку, оба процесса должны ждать, а не читать прежний лимит.
    $db->beginTransaction();
    $db->prepare("UPDATE events SET content=jsonb_set(content, '{hallCapacity}', '2') WHERE id=?")->execute([$id]);
    $workers = [];
    foreach (['x', 'y'] as $key) {
        putenv("PGAPPNAME=$schema");
        $p = proc_open([PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, 'worker', $key], [1 => ['pipe', 'w']], $pipes);
        $workers[$key] = [$p, $pipes[1]];
    }
    $deadline = microtime(true) + 5;
    do {
        $q = $db->query("SELECT count(*) FROM pg_stat_activity WHERE application_name='$schema' AND wait_event_type='Lock'");
        if ((int) $q->fetchColumn() === 2) {
            break;
        }
        $db->query('SELECT pg_stat_clear_snapshot()');
        usleep(10000);
    } while (microtime(true) < $deadline);
    assert(microtime(true) < $deadline);
    $db->commit();
    $results = [];
    foreach ($workers as $key => [$p, $pipe]) {
        $results[$key] = stream_get_contents($pipe);
        fclose($pipe);
        assert(proc_close($p) === 0);
        assert($inventory->allocate($id, $key, [$key.'1' => 'hall', $key.'2' => 'hall'], false) === $results[$key]);
    }
    sort($results);
    assert($results === ['allocated', 'insufficient'] && $remaining() === 0);

    // Первая сторона завершилась после фиксации; вызывающий не получил результата.
    $project(4);
    $worker = proc_open(
        [PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, 'worker', 'lost'],
        [1 => ['file', '/dev/null', 'w']],
        $pipes
    );
    assert(proc_close($worker) === 0);
    assert($inventory->allocate($id, 'lost', ['lost1' => 'hall', 'lost2' => 'hall'], false) === 'allocated');
    assert($remaining() === 0 && !$inventory->availability($id)['overCapacity']);
    echo "Импорт, учёт, публичное чтение, конкуренция и повтор проверены.\n";
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
