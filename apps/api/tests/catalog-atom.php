<?php

use App\Content\EventBatch;

require __DIR__.'/../src/Content/EventBatch.php';
$card = [
    'id' => 'atom', 'published' => true, 'title' => 'Встреча', 'description' => 'Описание',
    'venue' => 'Зал', 'city' => 'Москва', 'program' => [], 'speakers' => [],
    'timezone' => 'UTC', 'startsAt' => '2028-03-01T12:00:00+00:00',
];
foreach ([
    ['startsAt', '0001-01-01T00:00:00+00:00', true],
    ['startsAt', '0000-01-01T00:00:00+00:00', false],
    ['startsAt', '2028-02-29T12:00:00+15:59', true],
    ['startsAt', '2028-02-29T12:00:00-15:59', true],
    ['startsAt', '2028-02-29T12:00:00+16:00', false],
    ['startsAt', '2028-02-29T12:00:00-16:00', false],
    ['startsAt', '2028-02-29T12:00:00+12:60', false],
    ['registrationOpensAt', '0000-01-01T12:00:00+00:00', false],
    ['registrationOpensAt', '2028-02-29T12:00:00+00:00', true],
    ['registrationOpensAt', '2028-02-29T12:00:00+03:00', false],
] as [$field, $value, $expected]) {
    try {
        EventBatch::parse(json_encode([[$field => $value] + $card], JSON_THROW_ON_ERROR));
        $accepted = true;
    } catch (UnexpectedValueException) {
        $accepted = false;
    }
    if ($accepted !== $expected) {
        throw new RuntimeException("Неверный результат для $field: $value");
    }
}
echo "Границы дат импорта проверены.\n";
