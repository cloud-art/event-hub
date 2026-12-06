<?php

use App\Content\EventProjection;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    exit(2);
}
[$early,$late] = file('php://stdin', FILE_IGNORE_NEW_LINES);
$older = json_decode($early, true, flags:JSON_THROW_ON_ERROR);
$newer = array_column(json_decode($late, true, flags:JSON_THROW_ON_ERROR), null, 'id');
$version = $newer['print-studio']['assignmentVersion'];
assert(is_int($version) && $version > $older[0]['assignmentVersion'] && $older[0]['assignmentVersion'] > EventProjection::EXPORT_BASE);

$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'snapshot_'.bin2hex(random_bytes(6));
$file = tempnam(sys_get_temp_dir(), 'snapshot-source-');
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    putenv("BITRIX_EXPORT_URL=$file");
    (new EventProjection($db))->migrate();
    $deliver = static function (string $body, int $rc, string $status) use ($file) {
        file_put_contents($file, $body);
        exec('cd '.escapeshellarg(dirname(__DIR__)).' && sh bin/sync.sh once 2>&1', $log, $code);
        if ($code !== $rc || !str_contains(implode("\n", $log), " status=$status ")) {
            throw new RuntimeException(implode("\n", $log));
        }
    };
    $legacy = array_map(fn ($row) => ['assignmentVersion' => 1796600000000000] + $row, $older);
    $deliver(json_encode($legacy, JSON_THROW_ON_ERROR), 0, 'ok');
    $deliver($early, 0, 'ok');
    $deliver($late, 0, 'ok');
    $state = fn () => $db->query('SELECT version,checked_at,id,published,withdrawn,content,account_id,revision FROM organizer_source
        CROSS JOIN events LEFT JOIN organizer_assignments ON event_id=id LEFT JOIN bitrix_import_receipts r ON r.event_id=id ORDER BY id')
        ->fetchAll(PDO::FETCH_ASSOC);
    $accepted = $state();
    $byId = array_column($accepted, null, 'id');
    assert((int)$accepted[0]['version'] === $version && $accepted[0]['checked_at'] !== null);
    assert((string)$byId['print-studio']['account_id'] === $newer['print-studio']['organizerId']);
    assert($byId['city-archive']['withdrawn'] && !$byId['city-archive']['published']);
    $db->query("SELECT pg_advisory_lock(hashtextextended('eventhub.bitrix.sync',0))");
    $deliver($late, 2, 'busy');
    $db->query("SELECT pg_advisory_unlock(hashtextextended('eventhub.bitrix.sync',0))");
    $empty = fn ($v) => json_encode(['events' => [],'assignmentVersion' => $v], JSON_THROW_ON_ERROR);
    foreach ([$late,$early,json_encode($legacy),$empty($version - 1),'[]'] as $stale) {
        $deliver($stale, 3, 'stale');
        assert($state() === $accepted);
    }
    $deliver($empty(PHP_INT_MAX), 0, 'ok');
    assert((int)$db->query('SELECT version FROM organizer_source WHERE checked_at IS NULL')->fetchColumn() === PHP_INT_MAX);
    assert(!(int)$db->query('SELECT count(*) FROM organizer_assignments')->fetchColumn());
    $deliver($empty(PHP_INT_MAX), 3, 'stale');
    $deliver($late, 3, 'stale');
    $deliver('{"events":[],"assignmentVersion":9223372036854775808}', 1, 'error');
    echo "Переход с микросекунд, точность bigint, пустой снимок, блокировка, повтор и обратная доставка проверены.\n";
} finally {
    unlink($file);
    $db->exec("DROP SCHEMA $schema CASCADE");
}
