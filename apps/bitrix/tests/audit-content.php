<?php

if (PHP_SAPI !== 'cli' || getenv('ISOLATED_AUDIT_TEST') !== '1') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
$id = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'=XML_ID'=>'print-studio'],false,false,['ID'])->Fetch()['ID'];
$price = CIBlockProperty::GetList([], ['IBLOCK_ID'=>$block,'CODE'=>'PRICE'])->Fetch()['ID'];
function snapshot(): array
{
    require_once '/www/local/modules/eventhub.content/export.php';
    $rows = eventHubExportRows(1);
    $snapshot = [];
    foreach ($rows as $row) {
        unset($row['assignmentVersion']);
        if (isset($snapshot[$row['id']])) throw new RuntimeException('Повтор ключа в выгрузке.');
        $snapshot[$row['id']] = $row;
    }
    return $snapshot;
}
$before = snapshot();
$db = \Bitrix\Main\Application::getConnection();
$db->startTransaction();
try {
    $item = new CIBlockElement();
    foreach (['XML_ID','EXTERNAL_ID'] as $key) {
        if ($item->Update($id, [$key=>'renamed-print-studio','NAME'=>'Недопустимая правка'])
            || !str_contains($item->LAST_ERROR, 'внешний код')) throw new RuntimeException('Не сработала защита ключа.');
    }
    foreach ([1, 2] as $attempt) {
        if (snapshot() !== $before) throw new RuntimeException("Отклонённая правка изменила экспорт №$attempt.");
    }
    if (!$item->Update($id, ['XML_ID'=>'print-studio','NAME'=>'Проверка сохранения'])) throw new RuntimeException($item->LAST_ERROR);
    $venue = CIBlockElement::GetProperty($block,$id,[],['CODE'=>'VENUE'])->Fetch()['VALUE'];
    $values = ['EVENT_FORMAT'=>'очный','TIMEZONE'=>'Europe/Moscow','REGISTRATION_OPENS'=>'2027-03-01 09:00',
        'HALL_CAPACITY'=>'0','CITY'=>'Казань','STARTS_AT'=>'2027-03-20T10:00:00+03:00','VENUE'=>$venue];
    foreach (['125.001'=>false, '125.000'=>true, '125.00'=>true, '0'=>true] as $value=>$expected) {
        // Отдельный элемент: неполный набор PROPERTY_VALUES не должен стирать контент print-studio.
        $created = $item->Add(['IBLOCK_ID'=>$block,'ACTIVE'=>'Y','NAME'=>'Проверка цены','DETAIL_TEXT'=>'Проверка цены.',
            'XML_ID'=>'audit-price-'.str_replace('.','-',(string)$value),'PROPERTY_VALUES'=>$values+[$price=>(string)$value]]);
        if ((bool)$created !== $expected) throw new RuntimeException('Неожиданный результат проверки цены '.$value.': '.$item->LAST_ERROR);
    }
    if (CIBlockElement::Delete($id)) throw new RuntimeException('Удалено мероприятие');
    if (!$item->Update($id,['ACTIVE'=>'N'])) throw new RuntimeException($item->LAST_ERROR);
    $draft = $item->Add(['IBLOCK_ID'=>$block,'ACTIVE'=>'N','NAME'=>'Черновик','XML_ID'=>'incomplete']);
    if (!$draft) throw new RuntimeException($item->LAST_ERROR);
    if ($item->Add(['IBLOCK_ID'=>$block,'ACTIVE'=>'N','NAME'=>'Неверный код','XML_ID'=>'bad/code'])
        || !str_contains($item->LAST_ERROR, 'внешний код')) throw new RuntimeException('Принят неверный код черновика или нет диагностики.');
    if ($item->Update($draft,['ACTIVE'=>'Y'])) throw new RuntimeException('Опубликован неполный черновик.');
    $online = $values;
    unset($online['HALL_CAPACITY']);
    $online['EVENT_FORMAT'] = 'онлайн';
    if (!$item->Update($draft,['ACTIVE'=>'Y','PROPERTY_VALUES'=>$online+['PRICE'=>'0']])) throw new RuntimeException($item->LAST_ERROR);
    if (!$item->Update($draft,['ACTIVE'=>'N'])) throw new RuntimeException($item->LAST_ERROR);
    $export = snapshot();
    if (!($export['incomplete']['publicationOnly'] ?? false) || $export['print-studio']['published'] || !$export['city-archive']['published']
        || isset($export['renamed-print-studio']) || !($export['print-studio']['publicationOnly'] ?? false)
        || !in_array($export['audit-price-125-000']['price'], ['125','125.0','125.00'], true)) {
        throw new RuntimeException('Не доставлены черновик, снятие публикации и соседняя карточка.');
    }
    echo "Цена, запрет удаления, снятие публикации и неполный черновик проверены в CMS.\n";
} finally {
    $db->rollbackTransaction();
}
if (snapshot() !== $before) throw new RuntimeException('Откат не восстановил исходный экспорт.');
