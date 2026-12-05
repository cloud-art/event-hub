<?php

$key = getenv('REVIEW_EVENT');
if (PHP_SAPI !== 'cli' || !preg_match('/^audit-[0-9a-f]{24}$/D', $key ?: '')) exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
if (!\Bitrix\Main\Loader::includeModule('iblock')) exit(1);
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
$filter = ['IBLOCK_ID'=>$block,'=XML_ID'=>$key,'CHECK_PERMISSIONS'=>'N'];
$row = CIBlockElement::GetList([], $filter, false, false, ['ID'])->Fetch();
if (getenv('REVIEW_ACTION') === 'create' && !$row) {
    $email = getenv('REVIEW_EMAIL');
    $user = CUser::GetByLogin(explode('@', $email)[0])->Fetch();
    if (!$user || $user['EMAIL'] !== $email || $user['ACTIVE'] !== 'Y'
        || getenv('EVENTHUB_STATUS_API') !== 'http://api:8080' || !getenv('BITRIX_STATUS_TOKEN')) exit(1);
    foreach (array_diff(CUser::GetUserGroup($user['ID']), [2]) as $group) {
        if ((int)$group === 1 || !in_array(CGroup::GetByID($group)->Fetch()['STRING_ID'] ?? null,
            ['RATING_VOTE','RATING_VOTE_AUTHORITY'], true)) exit(1);
    }
    $body = file_get_contents('http://api:8080/internal/bitrix/organizer/'.(int)$user['ID'], false,
        stream_context_create(['http'=>['timeout'=>3,'follow_location'=>0,
            'header'=>'Authorization: Bearer '.getenv('BITRIX_STATUS_TOKEN')."\r\n"]]));
    $owner = json_decode($body ?: '{}', true)['accountId'] ?? '';
    if (!preg_match('/^[1-9][0-9]{0,17}$/D', $owner)) exit(1);
    $venues = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'venues','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
    $venue = CIBlockElement::GetList([], ['IBLOCK_ID'=>$venues,'=XML_ID'=>'print-workshop'], false, false, ['ID'])->Fetch();
    if (!$venue) exit(1);
    $id = (new CIBlockElement())->Add(['IBLOCK_ID'=>$block,'XML_ID'=>$key,'NAME'=>$key,'ACTIVE'=>'Y',
        'DETAIL_TEXT'=>'Проверка отзыва назначения', 'PROPERTY_VALUES'=>['ORGANIZER_ID'=>$owner,
        'CITY'=>'Казань','VENUE'=>$venue['ID'],'STARTS_AT'=>date(DATE_ATOM,time()+86400),
        'TIMEZONE'=>'Europe/Moscow','REGISTRATION_OPENS'=>'2026-01-01 09:00','PRICE'=>'0',
        'EVENT_FORMAT'=>'очный','HALL_CAPACITY'=>'4']]);
    if (!$id) exit(1);
    echo "$id:$owner\n";
} elseif (getenv('REVIEW_ACTION') === 'revoke' && $row && (string)$row['ID'] === getenv('REVIEW_ID')) {
    $owner = CIBlockElement::GetProperty($block,$row['ID'],[],['CODE'=>'ORGANIZER_ID'])->Fetch();
    if (!$owner || (string)$owner['VALUE'] !== getenv('REVIEW_OWNER')) exit(1);
    CIBlockElement::SetPropertyValuesEx($row['ID'],$block,['ORGANIZER_ID'=>false]);
    $after = CIBlockElement::GetProperty($block,$row['ID'],[],['CODE'=>'ORGANIZER_ID'])->Fetch();
    if (!$after || (string)$after['VALUE'] !== '') exit(1);
} else {
    exit(2);
}
