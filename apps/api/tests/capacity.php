<?php

use App\Content\EventBatch;

require __DIR__.'/../src/Content/EventBatch.php';
if (!isset($argv[1])) {
    exit(2);
}
$sample = json_decode(file_get_contents($argv[1]), true, flags: JSON_THROW_ON_ERROR)[0];
foreach ([null, 0, 35, -1, 2.5, '2'] as $capacity) {
    $sample['hallCapacity'] = $capacity;
    $valid = $capacity === null || (is_int($capacity) && $capacity >= 0);
    try {
        $event = EventBatch::parse(json_encode([$sample], JSON_THROW_ON_ERROR))[$sample['id']];
        if (!$valid || ($event['hallCapacity'] ?? null) !== $capacity) {
            throw new RuntimeException('Нарушен контракт вместимости.');
        }
    } catch (UnexpectedValueException $error) {
        if ($valid) {
            throw $error;
        }
    }
}
echo "Контракт вместимости проверен.\n";
