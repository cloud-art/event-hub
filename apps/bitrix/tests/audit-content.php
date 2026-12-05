<?php

if (PHP_SAPI !== 'cli' || getenv('ISOLATED_AUDIT_TEST') !== '1') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
$id = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'=XML_ID'=>'print-studio'],false,false,['ID'])->Fetch()['ID'];
$price = CIBlockProperty::GetList([], ['IBLOCK_ID'=>$block,'CODE'=>'PRICE'])->Fetch()['ID'];
$db = \Bitrix\Main\Application::getConnection();
$db->startTransaction();
try {
    $item = new CIBlockElement();
    if ($item->Update($id, ['PROPERTY_VALUES'=>[$price=>[['VALUE'=>'125.001']]]])) throw new RuntimeException('Цена с долями копейки сохранена');
    foreach (['0','125.00'] as $value) {
        if (!$item->Update($id,['PROPERTY_VALUES'=>[$price=>[['VALUE'=>$value]]]])) throw new RuntimeException($item->LAST_ERROR);
    }
    if (CIBlockElement::Delete($id)) throw new RuntimeException('Удалено мероприятие');
    if (!$item->Update($id,['ACTIVE'=>'N'])) throw new RuntimeException($item->LAST_ERROR);
    $draft = $item->Add(['IBLOCK_ID'=>$block,'ACTIVE'=>'N','NAME'=>'Черновик','XML_ID'=>'incomplete']);
    if (!$draft) throw new RuntimeException($item->LAST_ERROR);
    ob_start();
    require '/www/local/modules/eventhub.content/export.php';
    $export = array_column(json_decode(ob_get_clean(),true,flags:JSON_THROW_ON_ERROR),null,'id');
    if (!($export['incomplete']['publicationOnly'] ?? false) || $export['print-studio']['published'] || !$export['city-archive']['published']) {
        throw new RuntimeException('Не доставлены черновик, снятие публикации и соседняя карточка.');
    }
    echo "Цена, запрет удаления, снятие публикации и неполный черновик проверены в CMS.\n";
} finally {
    $db->rollbackTransaction();
}
