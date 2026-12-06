<?php

use App\Content\EventBatch;
use App\Content\EventProjection;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужна изолированная база и включённые проверки.');
}
$packets = file('php://stdin', FILE_IGNORE_NEW_LINES);
if (count($packets) !== 3) {
    throw new RuntimeException('Ожидались три полных пакета экспортёра.');
}
[$before, $mixed, $invalidPublic] = $packets;
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'draft_import_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $import = fn ($body) => $projection->import(EventBatch::parse($body), $db->query('SELECT clock_timestamp()')->fetchColumn());
    $import($before);
    $old = EventBatch::parse($before);
    $batch = EventBatch::parse($mixed);
    $import($mixed);
    assert(array_keys($old) === array_keys($batch));
    assert($projection->find('review-6-neighbor')['title'] === 'После изменения');
    $version = $batch['review-6-neighbor']['assignmentVersion'];
    assert(is_int($version) && $version > $old['review-6-neighbor']['assignmentVersion']);
    $read = fn () => $db->query('SELECT e.id,e.content,e.published,e.withdrawn,r.revision,a.account_id,s.version
        FROM events e JOIN bitrix_import_receipts r ON r.event_id=e.id LEFT JOIN organizer_assignments a ON a.event_id=e.id
        CROSS JOIN organizer_source s ORDER BY e.id')->fetchAll(PDO::FETCH_ASSOC);
    $accepted = $read();
    $byId = array_column($accepted, null, 'id');
    foreach (['review-6-bad-date', 'review-6-withdraw'] as $id) {
        $marker = $batch[$id];
        assert($old[$id]['published'] && $projection->find($id) === 'gone');
        assert($marker['publicationOnly'] && !$marker['published'] && $marker['assignmentVersion'] === $version);
        assert($marker['contentRevision'] !== $old[$id]['contentRevision'] && $byId[$id]['revision'] === $marker['contentRevision']);
        assert((string) $byId[$id]['account_id'] === '12' && (int) $byId[$id]['version'] === $version);
        assert(json_decode($byId[$id]['content'], true)['startsAt'] === $old[$id]['startsAt']);
    }
    $brokenRevision = json_decode($mixed, flags: JSON_THROW_ON_ERROR);
    $brokenRevision[0]->contentRevision = 'broken';
    foreach ([$invalidPublic, substr($mixed, 0, -1), json_encode($brokenRevision, JSON_THROW_ON_ERROR)] as $invalid) {
        try {
            $import($invalid);
            throw new RuntimeException('Недостоверный пакет принят.');
        } catch (UnexpectedValueException | JsonException) {
            assert($read() === $accepted);
        }
    }
    echo "Пакет Битрикса применён целиком; публичная ошибка, неверная версия и обрыв не заменили результат.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
