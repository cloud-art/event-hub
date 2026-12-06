<?php

if (PHP_SAPI !== 'cli' || getenv('ORGANIZER_TEST') !== 'isolated') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');
$venues = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'venues','CHECK_PERMISSIONS'=>'N'])->Fetch();
$venue = $venues ? CIBlockElement::GetList(['ID'=>'ASC'], ['IBLOCK_ID'=>$venues['ID'],'ACTIVE'=>'Y'],
    false, ['nTopCount'=>1], ['ID','NAME'])->Fetch() : false;
if (!$venue || trim($venue['NAME']) === '') throw new RuntimeException('Для теста нужна площадка с названием.');
$login = getenv('FORM_LOGIN');
$user = new CUser();
$cms = $user->Add(['LOGIN'=>$login,'EMAIL'=>$login.'@example.invalid','ACTIVE'=>'Y',
    'PASSWORD'=>getenv('FORM_PASSWORD'),'CONFIRM_PASSWORD'=>getenv('FORM_PASSWORD')]);
if (!$cms) throw new RuntimeException($user->LAST_ERROR);
$account = (string)random_int(100000000, 999999999);
$dir = '/tmp/organizer-status/internal/bitrix/organizer';
mkdir($dir, 0700, true);
if (!file_put_contents("$dir/$cms", json_encode(['accountId'=>$account], JSON_THROW_ON_ERROR))) {
    throw new RuntimeException('Не создан тестовый ответ о связи аккаунта.');
}
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
$item = new CIBlockElement();
foreach (['онлайн','очный','гибридный','без цены'] as $i=>$name) {
    $draft = $name === 'без цены';
    if (!$item->Add(['IBLOCK_ID'=>$block,'XML_ID'=>"$login-$i",'NAME'=>$name,'ACTIVE'=>$draft ? 'N' : 'Y',
        'DETAIL_TEXT'=>'Проверка изменения вместимости через форму организатора.',
        'PROPERTY_VALUES'=>['CITY'=>'Москва','VENUE'=>$venue['ID'],'STARTS_AT'=>'2027-03-20T12:00:00+03:00',
            'ORGANIZER_ID'=>$account,'EVENT_FORMAT'=>$draft ? 'очный' : $name,
            'HALL_CAPACITY'=>'7','TIMEZONE'=>'Europe/Moscow','REGISTRATION_OPENS'=>'2027-03-01 09:00']
            + ($draft ? [] : ['PRICE'=>'0'])])) throw new RuntimeException($item->LAST_ERROR);
}
require_once '/www/local/modules/eventhub.content/export.php';
require_once '/audit-api/EventBatch.php';
$events = \App\Content\EventBatch::parse(json_encode(eventHubExportRows(1), JSON_THROW_ON_ERROR), fullBitrix: true);
foreach ([true, true, true, false] as $i=>$published) {
    if (($events["$login-$i"]['published'] ?? null) !== $published) {
        throw new RuntimeException('Тестовая карточка отсутствует или неверно опубликована в выгрузке.');
    }
}
