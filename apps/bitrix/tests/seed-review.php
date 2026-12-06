<?php
use Bitrix\Main\Config\Option;

if (PHP_SAPI !== 'cli') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');
$module = 'eventhub.content';
function check($ok, string $message): void {
    if (!$ok) { fwrite(STDERR, "$message\n"); exit(1); }
}
function element($code, $key) {
    $block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>$code,'CHECK_PERMISSIONS'=>'N'])->Fetch();
    return CIBlockElement::GetList([], ['IBLOCK_ID'=>$block['ID'],'=XML_ID'=>$key], false, false,
        ['ID','IBLOCK_ID','NAME'])->Fetch();
}
$mode = $argv[1];
switch ($mode) {
case 'clean':
    check(!CIBlockType::GetByID('eventhub')->Fetch() && !\Bitrix\Main\ModuleManager::isModuleInstalled($module)
        && Option::get($module, 'initial_content', '') === '', 'Нужна чистая CMS без EventHub.');
    break;
case 'interrupt':
    AddEventHandler('iblock', 'OnBeforeIBlockElementAdd', static function (&$fields) {
        if ($fields['XML_ID'] === 'city-archive') exit(37);
    });
    require '/www/local/modules/eventhub.content/seed.php';
    break;
case 'partial':
case 'legacy-partial':
    check(Option::get($module, 'initial_content') === 'pending' && element('events', 'print-studio')
        && !element('events', 'city-archive'), 'Нет ожидаемого частичного наполнения.');
    if ($mode === 'legacy-partial') Option::delete($module, ['name'=>'initial_content']);
    break;
case 'edit':
    check(Option::get($module, 'initial_content') === 'done', 'Наполнение не завершено.');
    check((new CIBlockElement())->Update(element('events','draft-session')['ID'], ['NAME'=>'Правка редактора']), 'Ошибка изменения.');
    foreach (['venues'=>'workshop', 'speakers'=>'oleg-lapin'] as $block=>$key)
        check(CIBlockElement::Delete(element($block,$key)['ID']), 'Ошибка удаления.');
    Option::delete($module, ['name'=>'initial_content']);
    break;
case 'retained':
    check(!element('venues','workshop') && !element('speakers','oleg-lapin')
        && element('events','draft-session')['NAME'] === 'Правка редактора', 'Прежний контент изменён.');
    break;
case 'expire':
    $row = element('events','dev-paid-meeting');
    CIBlockElement::SetPropertyValuesEx($row['ID'], $row['IBLOCK_ID'], ['STARTS_AT'=>'2020-01-01T10:00:00+03:00']);
    break;
case 'ordinary':
    check(!element('events','dev-open-meeting-2'), 'Обычный запуск создал новый выпуск.');
    break;
case 'history':
    $row = element('events','dev-paid-meeting');
    check(CIBlockElement::GetProperty($row['IBLOCK_ID'], $row['ID'], [], ['CODE'=>'STARTS_AT'])->Fetch()['VALUE']
        === '2020-01-01T10:00:00+03:00', 'Дата исторической встречи изменилась.');
    foreach (['dev-open-meeting','dev-paid-meeting'] as $key)
        check(element('events',$key) && element('events',$key.'-2') && !element('events',$key.'-3'), 'Неверный состав выпусков.');
    break;
default: exit(2);
}
echo "$mode\n";
