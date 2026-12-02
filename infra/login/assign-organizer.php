<?php

// Передаётся на stdin CLI только в проверочном профиле.
$id = getenv('REVIEW_ORGANIZER_ID');
if (PHP_SAPI !== 'cli' || !preg_match('/^[1-9][0-9]{0,17}$/D', $id ?: '')) exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
try {
    if (!\Bitrix\Main\Loader::includeModule('iblock')) throw new RuntimeException('Не загружены инфоблоки.');
    $block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch()['ID'];
    $events = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'=XML_ID'=>'print-studio'],false,false,['ID']);
    $event = $events->Fetch();
    if (!$event || $events->Fetch()) throw new RuntimeException('Неоднозначная демонстрационная карточка.');
    $property = static fn () => CIBlockElement::GetProperty($block,$event['ID'],[],['CODE'=>'ORGANIZER_ID'])->Fetch();
    $previous = $property();
    if (!$previous || !in_array((string)$previous['VALUE'],['',$id],true)) {
        throw new RuntimeException('Назначение не изменено: свойство отсутствует или назначен другой организатор.');
    }
    if ((string)$previous['VALUE'] !== $id) {
        CIBlockElement::SetPropertyValuesEx($event['ID'],$block,['ORGANIZER_ID'=>$id]);
        if ((string)$property()['VALUE'] !== $id) throw new RuntimeException('Назначение не сохранено.');
    }
} catch (Throwable $e) {
    file_put_contents('php://stderr',$e instanceof RuntimeException ? $e->getMessage()."\n" : "Не удалось проверить назначение.\n");
    exit(1);
}
