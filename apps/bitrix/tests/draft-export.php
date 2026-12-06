<?php

if (PHP_SAPI !== 'cli' || getenv('ISOLATED_AUDIT_TEST') !== '1') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');

function exportPacket(): string
{
    static $version = 0;
    require_once '/www/local/modules/eventhub.content/export.php';
    try {
        return json_encode(eventHubExportRows(++$version), JSON_THROW_ON_ERROR);
    } catch (Throwable $error) {
        fwrite(STDERR, "Не удалось выгрузить мероприятия: {$error->getMessage()}\n");
        exit(1);
    }
}

$mode = $argv[1];
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
$venues = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'venues','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
$venue = CIBlockElement::GetList([], ['IBLOCK_ID'=>$venues], false, false, ['ID'])->Fetch()['ID'];
$db = \Bitrix\Main\Application::getConnection();
$db->startTransaction();
try {
    $item = new CIBlockElement();
    foreach (['bad-date', 'neighbor', 'withdraw'] as $name) {
        $ids[$name] = $item->Add(['IBLOCK_ID'=>$block, 'XML_ID'=>'review-6-'.$name, 'ACTIVE'=>'Y',
            'NAME'=>'До изменения', 'DETAIL_TEXT'=>'Описание',
            'PROPERTY_VALUES'=>['CITY'=>'Москва', 'VENUE'=>$venue, 'EVENT_FORMAT'=>'очный', 'PRICE'=>'0',
                'HALL_CAPACITY'=>'4', 'STARTS_AT'=>'2100-03-10T12:00:00+03:00', 'TIMEZONE'=>'Europe/Moscow',
                'REGISTRATION_OPENS'=>'2099-12-01 09:00', 'ORGANIZER_ID'=>'12']]);
        if (!$ids[$name]) throw new RuntimeException($item->LAST_ERROR);
    }
    if ($mode === 'mixed') $before = exportPacket();
    foreach (['bad-date', 'withdraw'] as $name) {
        if (!$item->Update($ids[$name], ['ACTIVE'=>'N'])) throw new RuntimeException($item->LAST_ERROR);
    }
    if (!$item->Update($ids['neighbor'], ['NAME'=>'После изменения'])) throw new RuntimeException($item->LAST_ERROR);
    CIBlockElement::SetPropertyValuesEx($ids['bad-date'], $block, ['STARTS_AT'=>'2100-02-30T12:00:00+03:00']);
    if ($mode === 'identity') {
        // Имитируем историческую порчу, которую штатный обработчик сохранения не пропустит.
        $db->queryExecute("UPDATE b_iblock_element SET XML_ID='' WHERE ID=".(int)$ids['bad-date']);
    } elseif ($mode === 'version') {
        $db->queryExecute("UPDATE b_iblock_property SET CODE='UNAVAILABLE' WHERE IBLOCK_ID=".(int)$block." AND CODE='ORGANIZER_ID'");
    } elseif ($mode !== 'mixed') {
        throw new RuntimeException('Неизвестный сценарий.');
    }
    $mixed = exportPacket();
    if ($mode !== 'mixed') throw new LogicException('Экспортёр принял повреждённый источник.');
    CIBlockElement::SetPropertyValuesEx($ids['neighbor'], $block, ['STARTS_AT'=>'2100-02-30T12:00:00+03:00']);
    echo $before, "\n", $mixed, "\n", exportPacket(), "\n";
} finally {
    $db->rollbackTransaction();
}
