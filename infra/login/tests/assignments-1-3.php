<?php

// Доступен только из CLI проверенной одноразовой CMS. Право обратно не выдаём.
if (PHP_SAPI !== 'cli') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
$settings = require '/www/bitrix/.settings.php';
$db = $settings['connections']['value']['default'] ?? [];
if (($db['host'] ?? '') !== 'db' || ($db['database'] ?? '') !== 'bx') exit(2);
require '/www/bitrix/modules/main/include/prolog_before.php';
if (!\Bitrix\Main\Loader::includeModule('iblock')) exit(2);
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
$rows = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'=XML_ID'=>'print-studio','CHECK_PERMISSIONS'=>'N'],
    false, false, ['ID']);
$row = $rows->Fetch();
if (!$row || $rows->Fetch()) exit(2);
$property = static fn () => CIBlockElement::GetProperty($block,$row['ID'],[],['CODE'=>'ORGANIZER_ID'])->Fetch();
$previous = $property();
if (!$previous) exit(2);
if (getenv('REVIEW_ACTION') === 'revoke') {
    $owner = getenv('REVIEW_OWNER');
    if (!preg_match('/^[1-9]\d*$/D', $owner ?: '') || (string)$previous['VALUE'] !== $owner) exit(2);
    CIBlockElement::SetPropertyValuesEx($row['ID'],$block,['ORGANIZER_ID'=>false]);
    $after = $property();
    if (!$after || (string)$after['VALUE'] !== '') exit(1);
} elseif (getenv('REVIEW_ACTION') === 'read') {
    echo (string)$previous['VALUE'];
} elseif (getenv('REVIEW_ACTION') === 'assigned') {
    $owner = getenv('REVIEW_OWNER');
    if (!preg_match('/^[1-9]\d*$/D', $owner ?: '')) exit(2);
    $owned = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'PROPERTY_ORGANIZER_ID'=>$owner,
        'CHECK_PERMISSIONS'=>'N'], false, false, ['ID','XML_ID']);
    $keys = [];
    while ($item = $owned->Fetch()) $keys[] = $item['XML_ID'];
    sort($keys, SORT_STRING);
    echo json_encode($keys, JSON_THROW_ON_ERROR);
} else exit(2);
