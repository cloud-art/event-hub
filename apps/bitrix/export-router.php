<?php

if ($_SERVER['REQUEST_METHOD'] !== 'GET' || $_SERVER['REQUEST_URI'] !== '/events') {
    http_response_code(404);
    return;
}
// CLI-модуль никогда не обслуживает запросы к публичной админке.
exec('timeout 12 php83 -d short_open_tag=On /www/local/modules/eventhub.content/export.php', $lines, $code);
if ($code !== 0) {
    http_response_code(503);
    return;
}
header('Content-Type: application/json');
echo implode("\n", $lines);
