<?php
// Только два тестовых образа FPM. Обычные ответы не задерживаем и не меняем.
header('X-Acceptance-Image: '.trim(file_get_contents('/opt/acceptance-version')));
if (file_exists('/opt/acceptance-empty') && parse_url($_SERVER['REQUEST_URI'] ?? '',PHP_URL_PATH)==='/api/v1/events') {
    header('Content-Type: application/json');
    echo '[]';
    exit;
}
if (($_SERVER['QUERY_STRING'] ?? '')==='acceptance-inflight=1') {
    header('X-Acceptance-Accepted: '.sprintf('%.6F',microtime(true)));
    usleep(1700000);
}
