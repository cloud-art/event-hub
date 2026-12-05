<?php
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');
$block = CIBlock::GetList([], ['TYPE'=>'eventhub', '=CODE'=>'events'])->Fetch()['ID'];
$item = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block, '=XML_ID'=>'print-studio'], false, false, ['ID'])->Fetch()['ID'];
if (!$item) throw new RuntimeException('Исходной карточки нет');
$now = new DateTimeImmutable('now', new DateTimeZone('Europe/Moscow'));
$poster = CIBlockPropertyEnum::GetList([], ['IBLOCK_ID'=>$block,'CODE'=>'CATALOG_POSTER','XML_ID'=>'press'])->Fetch();
if (!$poster) throw new RuntimeException('Не найден вариант афиши');
CIBlockElement::SetPropertyValuesEx($item, $block, [
    'CATALOG_POSTER'=>$poster['ID'],
    'PRICE'=>'125', 'HALL_CAPACITY'=>2, 'EVENT_FORMAT'=>'очный', 'TIMEZONE'=>'Europe/Moscow',
    'STARTS_AT'=>$now->modify('+3 days')->format(DATE_ATOM),
    'REGISTRATION_OPENS'=>$now->modify('-1 day')->format('Y-m-d H:i'),
]);
if (!(new CIBlockElement())->Update($item, ['ACTIVE'=>'Y'])) throw new RuntimeException('Не удалось опубликовать карточку');
