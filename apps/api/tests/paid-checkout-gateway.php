<?php

// Этот обработчик обслуживает только дочерний сервер теста, без внешнего шлюза.
$dir = getenv('PAID_CHECKOUT_TMP');
if (PHP_SAPI !== 'cli-server' || getenv('PAID_CHECKOUT_TEST') !== '1' || !$dir
    || !preg_match('/^checkout_[a-f0-9]{16}$/D', basename($dir))
    || dirname($dir) !== sys_get_temp_dir() || !is_file("$dir/mode")
    || $_SERVER['REQUEST_METHOD'] !== 'POST'
    || $_SERVER['REQUEST_URI'] !== '/v1/payments') {
    http_response_code(404);
    return;
}
$key = $_SERVER['HTTP_IDEMPOTENCY_KEY'] ?? '';
$raw = file_get_contents('php://input');
$body = json_decode($raw, true, flags: JSON_THROW_ON_ERROR);
$mode = file_get_contents("$dir/mode");
file_put_contents("$dir/posts", json_encode([$key, $raw])."\n", FILE_APPEND);
if ($key === '' || $key !== ($body['metadata']['order_id'] ?? null)) {
    http_response_code(400);
    return;
}
$receipt = "$dir/receipt-".hash('sha256', $key);
if (!file_exists($receipt)) {
    $hex = bin2hex(random_bytes(16));
    $id = substr($hex, 0, 8).'-'.substr($hex, 8, 4).'-'.substr($hex, 12, 4).'-'.substr($hex, 16, 4).'-'.substr($hex, 20);
    file_put_contents($receipt, json_encode([$raw, $id]));
}
[$saved, $id] = json_decode(file_get_contents($receipt), true, flags: JSON_THROW_ON_ERROR);
if ($saved !== $raw) {
    http_response_code(409);
    return;
}
if ($mode === 'timeout') {
    sleep(5);
} // Платёж сохранён до таймаута клиента (3 секунды).
$origin = $mode === 'wrong-origin' ? 'https://other.invalid' : getenv('GATEWAY_PUBLIC_ORIGIN');
header('Content-Type: application/json');
echo json_encode(['id' => $id, 'status' => 'pending', 'amount' => $body['amount'],
    'metadata' => $body['metadata'], 'confirmation' => ['type' => 'redirect', 'confirmation_url' => "$origin/pay/$id"]]);
