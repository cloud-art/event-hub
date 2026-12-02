<?php
// Только для нового изолированного приёмочного проекта.
if (PHP_SAPI !== 'cli' || getenv('ORGANIZER_TEST') !== 'isolated') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
$row = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'=XML_ID'=>'print-studio'],false,false,['ID'])->Fetch();
if (!$row) exit(1);
CIBlockElement::SetPropertyValuesEx($row['ID'],$block,['ORGANIZER_ID'=>getenv('TEST_ASSIGNMENT') ?: false]);
