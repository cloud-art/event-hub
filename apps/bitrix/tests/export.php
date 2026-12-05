<?php

use App\Content\EventBatch;

require dirname(__DIR__, 2).'/api/src/Content/EventBatch.php';
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');

function readExport(): array
{
    ob_start();
    require '/www/local/modules/eventhub.content/export.php';
    $body = ob_get_clean();
    $batch = EventBatch::parse($body);
    foreach (json_decode($body, true, flags: JSON_THROW_ON_ERROR) as $row) {
        if ($row !== $batch[$row['id']]) {
            throw new RuntimeException('Выдача содержит поля вне контракта каталога.');
        }
        unset($batch[$row['id']]['assignmentVersion']);
    }
    return $batch;
}

$before = readExport();
$block = CIBlock::GetList([], ['TYPE' => 'eventhub', '=CODE' => 'events', 'CHECK_PERMISSIONS' => 'N'])->Fetch();
$row = CIBlockElement::GetList([], ['IBLOCK_ID' => $block['ID'], '=XML_ID' => 'print-studio'], false, false, ['ID'])->Fetch();
$db = \Bitrix\Main\Application::getConnection();
$db->startTransaction();
try {
    $title = 'Проверка выдачи '.bin2hex(random_bytes(4));
    $element = new CIBlockElement();
    if (!$element->Update($row['ID'], ['NAME' => $title, 'ACTIVE' => 'N'])) {
        throw new RuntimeException($element->LAST_ERROR);
    }
    $expected = $before;
    $expected['print-studio']['title'] = $title;
    $expected['print-studio']['published'] = false;
    CIBlockElement::SetPropertyValuesEx($row['ID'], $block['ID'], [
        'PRICE' => '0', 'REGISTRATION_OPENS' => '2027-03-01 09:00',
        'STREAM_URL' => 'https://stream.example.invalid/private-test',
    ]);
    $expected['print-studio']['price'] = '0';
    $expected['print-studio']['registrationOpensAt'] = '2027-03-01T09:00:00+03:00';
    $expected['print-studio']['streamUrl'] = 'https://stream.example.invalid/private-test';
    $changed = readExport();
    if ($changed['print-studio']['contentRevision'] === $before['print-studio']['contentRevision']) {
        throw new RuntimeException('Версия карточки не изменилась.');
    }
    $expected['print-studio']['contentRevision'] = $changed['print-studio']['contentRevision'];
    if ($changed !== $expected) {
        throw new RuntimeException('После правки изменился ID, состав партии или постороннее поле.');
    }
} finally {
    $db->rollbackTransaction();
}
if (readExport() !== $before) {
    throw new RuntimeException('Исходный контент не восстановлен.');
}
echo "Контракт, состав полей, постоянный ID и отмена тестовой правки проверены.\n";
