<?php

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$_SERVER['DOCUMENT_ROOT'] = '/www';
require_once '/www/bitrix/modules/main/include/prolog_before.php';
require_once __DIR__.'/export-snapshot.php';
eventHubInstallExportCounter(\Bitrix\Main\Application::getConnection());
