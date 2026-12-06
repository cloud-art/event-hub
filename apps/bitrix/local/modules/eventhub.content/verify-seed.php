<?php

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$_SERVER['DOCUMENT_ROOT'] = '/www';
require_once '/www/bitrix/modules/main/include/prolog_before.php';
if (!\Bitrix\Main\Loader::includeModule('iblock') || !\Bitrix\Main\Loader::includeModule('eventhub.content')) {
    throw new RuntimeException('Модуль контента недоступен.');
}

$items = [];
foreach (['events', 'venues', 'speakers'] as $code) {
    $result = CIBlock::GetList([], ['TYPE' => 'eventhub', '=CODE' => $code, 'CHECK_PERMISSIONS' => 'N']);
    $block = $result->Fetch();
    if (!$block || $result->Fetch()) throw new RuntimeException('Неоднозначный инфоблок.');
    $blocks[$code] = $block['ID'];
    $rows = CIBlockElement::GetList([], ['IBLOCK_ID' => $block['ID']], false, false, ['ID', 'XML_ID', 'NAME']);
    while ($row = $rows->Fetch()) {
        if (isset($items[$code][$row['XML_ID']])) throw new RuntimeException('Повтор внешнего идентификатора.');
        $items[$code][$row['XML_ID']] = $row;
    }
}

$keys = require __DIR__.'/seed-keys.php';
foreach (json_decode(file_get_contents('/dist/events.json'), true, flags: JSON_THROW_ON_ERROR) as $event) {
    $row = $items['events'][$event['id']] ?? null;
    if (!$row || $row['NAME'] !== $event['title']) throw new RuntimeException('Не подтверждено мероприятие.');
    foreach (['VENUE' => [$event['venue']], 'SPEAKERS' => $event['speakers']] as $property => $expected) {
        $ids = [];
        $links = CIBlockElement::GetProperty($blocks['events'], $row['ID'], ['sort' => 'asc', 'value_id' => 'asc'],
            ['CODE' => $property]);
        while ($link = $links->Fetch()) if ($link['VALUE']) $ids[] = (int)$link['VALUE'];
        $kind = $property === 'VENUE' ? 'venues' : 'speakers';
        $wanted = [];
        foreach ($expected as $name) {
            $key = $keys[$kind][$name];
            if (($items[$kind][$key]['NAME'] ?? null) !== $name) throw new RuntimeException('Не подтверждён внешний код связи.');
            $wanted[] = (int)$items[$kind][$key]['ID'];
        }
        if ($wanted !== $ids) throw new RuntimeException('Не подтверждены связи мероприятия.');
    }
}
