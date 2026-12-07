<?php

// Фикстура экспорта Битрикса для тестов: повторяет то, что
// apps/bitrix/local/modules/eventhub.content/seed.php создаёт из infra/source/events.json,
// а export.php выгружает по контракту GET export:8090/events.
// Запуск: php infra/test/export/generate.php > infra/test/export/events.json

const EXPORT_VERSION = 4000000000000000001;

$participation = [
    'print-studio' => ['theme' => 'Печать', 'format' => 'hybrid', 'hallCapacity' => 1, 'price' => '0', 'opens' => '2027-03-01 09:00'],
    'city-archive' => ['theme' => 'История', 'format' => 'onsite', 'hallCapacity' => 20, 'price' => '125.00', 'opens' => '2027-03-01 09:00'],
];
$source = json_decode((string) file_get_contents(dirname(__DIR__, 2).'/source/events.json'), true, flags: JSON_THROW_ON_ERROR);
$rows = [];
foreach ($source as $event) {
    $assignment = ['organizerId' => null, 'assignmentVersion' => EXPORT_VERSION];
    if (!$event['published']) {
        $rows[] = [...$assignment, 'id' => $event['id'], 'published' => false, 'publicationOnly' => true];
        continue;
    }
    $terms = $participation[$event['id']] ?? [];
    $opens = isset($terms['opens'])
        ? DateTimeImmutable::createFromFormat('!Y-m-d H:i', $terms['opens'], new DateTimeZone($event['timezone']))
        : false;
    $rows[] = [
        ...$assignment,
        'id' => $event['id'], 'published' => true, 'title' => $event['title'],
        'city' => $event['city'], 'startsAt' => $event['startsAt'],
        ...(isset($terms['theme']) ? ['theme' => $terms['theme']] : []),
        'timezone' => $event['timezone'], 'description' => $event['description'],
        'venue' => $event['venue'], 'program' => $event['program'],
        'hallCapacity' => $terms['hallCapacity'] ?? null, 'price' => $terms['price'] ?? null,
        'catalogPoster' => null,
        'registrationOpensAt' => $opens ? $opens->format(DateTimeInterface::ATOM) : null,
        'streamUrl' => null, 'format' => $terms['format'] ?? null,
        'speakers' => $event['speakers'],
    ];
}
foreach ($rows as &$row) {
    $content = $row;
    unset($content['assignmentVersion']);
    $row['contentRevision'] = hash('sha256', json_encode($content, JSON_THROW_ON_ERROR));
}
unset($row);
echo json_encode($rows, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), "\n";
