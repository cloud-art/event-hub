<?php

use App\Registration\HistoricalPaymentReview;
use GuzzleHttp\Client;

require dirname(__DIR__).'/vendor/autoload.php';
try {
    $args = array_slice($argv ?? [], 1);
    $report = $args === ['report'];
    if (!$report && (count($args) !== 2 || $args[0] !== 'apply')) {
        throw new InvalidArgumentException('Использование: report или apply подтверждённый-список.json');
    }
    if (!$report) {
        $raw = file_get_contents($args[1], length: 65537);
        $items = $raw !== false && strlen($raw) <= 65536 ? json_decode($raw, true, flags: JSON_THROW_ON_ERROR) : null;
        if (!is_array($items) || !array_is_list($items) || !$items || count($items) > 50) {
            throw new InvalidArgumentException('Нужен список от 1 до 50 операций.');
        }
        foreach ($items as $item) {
            if (!is_array($item) || count($item) !== 3
                || !in_array($item['kind'] ?? null, ['attempt','notification','cancellation'], true)
                || !is_string($item['id'] ?? null) || !preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/D', $item['id'])
                || !is_string($item['proof'] ?? null) || !preg_match('/^[0-9a-f]{64}$/D', $item['proof'])) {
                throw new InvalidArgumentException('Каждая операция должна содержать kind, id и proof из отчёта.');
            }
        }
    }
    if (!getenv('GATEWAY_SECRET') || !getenv('GATEWAY_URL')) {
        throw new InvalidArgumentException('Нужны адрес и секрет выбранного шлюза.');
    }
    $db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
    $db->exec("SET TIME ZONE 'UTC'");
    $review = new HistoricalPaymentReview($db, new Client(['base_uri' => getenv('GATEWAY_URL'),
        'auth' => [getenv('GATEWAY_SHOP_ID') ?: 'eventhub-shop',getenv('GATEWAY_SECRET')]]));
    $print = static fn (array $row) => printf("%s\n", json_encode($row, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
    if ($report) {
        foreach ($review->candidates() as [$kind,$id]) {
            $print($review->inspect($kind, $id));
        }
    } else {
        $skipped = false;
        foreach ($items as $item) {
            $row = $review->inspect($item['kind'], $item['id'], $item['proof']);
            $print($row);
            $skipped = $skipped || !in_array($row['result'], ['reserved','already_applied'], true);
        }
        exit($skipped ? 3 : 0);
    }
} catch (InvalidArgumentException $e) {
    fwrite(STDERR, $e->getMessage()."\n");
    exit(2);
} catch (Throwable) {
    fwrite(STDERR, "Команда остановлена. Завершённые операции сохранены; продолжайте с тем же списком.\n");
    exit(1);
}
