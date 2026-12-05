<?php

if (PHP_SAPI !== 'cli' || getenv('ORGANIZER_TEST') !== 'isolated') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
$id = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'=XML_ID'=>'print-studio'], false, false, ['ID'])->Fetch()['ID'];
if (in_array(getenv('REASSIGN'),['0','1'],true)) {
    CIBlockElement::SetPropertyValuesEx($id,$block,['ORGANIZER_ID'=>getenv('REASSIGN') === '1' ? '402' : '401']);
    exit;
}
foreach (['first','second'] as $name) {
    $user = new CUser();
    $password = getenv('FORM_TEST_PASSWORD');
    $cms = $user->Add(['LOGIN'=>'test-'.$name,'EMAIL'=>$name.'@example.invalid','ACTIVE'=>'Y',
        'PASSWORD'=>$password,'CONFIRM_PASSWORD'=>$password]);
    if (!$cms) throw new RuntimeException($user->LAST_ERROR);
    echo "$name=$cms\n";
}
CIBlockElement::SetPropertyValuesEx($id,$block,['ORGANIZER_ID'=>'401']);
$element = new CIBlockElement();
if (!$element->Update($id, ['ACTIVE'=>'N'])) throw new RuntimeException($element->LAST_ERROR);
CIBlockElement::SetPropertyValuesEx($id,$block,['HALL_CAPACITY'=>false]);
if (!$element->Add(['IBLOCK_ID'=>$block,'XML_ID'=>'audit-rollback','NAME'=>'Черновик без цены','ACTIVE'=>'N',
    'PROPERTY_VALUES'=>['ORGANIZER_ID'=>'401','EVENT_FORMAT'=>'очный','HALL_CAPACITY'=>'3',
        'TIMEZONE'=>'Europe/Moscow','REGISTRATION_OPENS'=>'2027-03-01 09:00']])) throw new RuntimeException($element->LAST_ERROR);
