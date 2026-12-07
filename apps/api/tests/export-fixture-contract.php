<?php

// Проверка контракта экспорта Битрикса на зафиксированных данных (infra/test/export).
// В CI заменяет сценарии с меткой bitrix: тот же разбор, что у bin/sync.php для полного снимка.
use App\Content\EventBatch;
use App\Content\EventProjection;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$body = file_get_contents('http://export:8090/events');
assert(is_string($body));
$rows = json_decode($body, true, flags: JSON_THROW_ON_ERROR);
$events = EventBatch::parse($body, true);
assert(array_keys($events) === array_column($rows, 'id'));
assert(count(array_unique(array_column($rows, 'assignmentVersion'))) === 1);
assert($rows[0]['assignmentVersion'] > EventProjection::EXPORT_BASE);
foreach ($rows as $row) {
    // Версия карточки — SHA-256 содержимого без поколения назначений, как в export.php.
    $content = $row;
    unset($content['assignmentVersion'], $content['contentRevision']);
    assert($row['contentRevision'] === hash('sha256', json_encode($content, JSON_THROW_ON_ERROR)));
    assert(array_key_exists('organizerId', $row));
    if ($row['published'] === false) {
        assert(($row['publicationOnly'] ?? null) === true);
        assert(array_keys($events[$row['id']]) === array_keys($row));
    }
}
$published = array_filter($events, fn (array $event) => $event['published']);
assert(array_keys($published) === ['print-studio', 'city-archive']);
assert($published['print-studio']['price'] === '0' && $published['print-studio']['hallCapacity'] === 1);
assert($published['city-archive']['price'] === '125.00' && $published['city-archive']['format'] === 'onsite');
echo "Контракт экспорта на зафиксированных данных проверен.\n";
