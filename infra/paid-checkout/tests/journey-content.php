<?php
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events'])->Fetch()['ID'];
$cms = new CIBlockElement();
foreach (['print-studio','city-archive'] as $code) {
    $item = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'=XML_ID'=>$code],false,false,['ID'])->Fetch();
    if (!$item) throw new RuntimeException("Нет карточки $code");
    if ($code === 'city-archive') {
        $now = new DateTimeImmutable('now', new DateTimeZone('Europe/Moscow'));
        CIBlockElement::SetPropertyValuesEx($item['ID'],$block,[
            'PRICE'=>'0','HALL_CAPACITY'=>20,'EVENT_FORMAT'=>'очный','TIMEZONE'=>'Europe/Moscow',
            'STARTS_AT'=>$now->modify('+3 days')->format(DATE_ATOM),
            'REGISTRATION_OPENS'=>$now->modify('-1 day')->format('Y-m-d H:i'),
        ]);
    }
    if (!$cms->Update($item['ID'],['ACTIVE'=>$code === 'city-archive' ? 'Y' : 'N'])) throw new RuntimeException($cms->LAST_ERROR);
}
