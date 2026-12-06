<?php

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__.'/guards.php';

function eventHubExportRows(int $snapshot, ?int $elementId = null): array
{
    $blocks = [];
    $list = CIBlock::GetList([], ['TYPE' => 'eventhub', 'CHECK_PERMISSIONS' => 'N']);
    while ($block = $list->Fetch()) {
        $blocks[$block['CODE']] = $block['ID'];
    }
    foreach (['venues', 'speakers', 'events'] as $code) {
        if (!isset($blocks[$code])) {
            throw new RuntimeException("Не найден инфоблок: $code");
        }
    }
    $names = $englishNames = [];
    foreach (['venues', 'speakers'] as $code) {
        $fields = ['ID', 'IBLOCK_ID', 'NAME'];
        if (CIBlockProperty::GetList([], ['IBLOCK_ID' => $blocks[$code], 'CODE' => 'NAME_EN'])->Fetch()) {
            $fields[] = 'PROPERTY_NAME_EN';
        }
        $rows = CIBlockElement::GetList([], ['IBLOCK_ID' => $blocks[$code]], false, false, $fields);
        while ($row = $rows->Fetch()) {
            $names[$code][$row['ID']] = $row['NAME'];
            $en = trim((string) ($row['PROPERTY_NAME_EN_VALUE'] ?? ''));
            if ($en !== '') $englishNames[$code][$row['ID']] = $en;
        }
    }

    $events = [];
    if (!CIBlockProperty::GetList([], ['IBLOCK_ID' => $blocks['events'], 'ACTIVE' => 'Y', 'CODE' => 'ORGANIZER_ID'])->Fetch()) {
        throw new RuntimeException('Источник назначений организаторов недоступен.');
    }
    $filter = ['IBLOCK_ID' => $blocks['events']];
    if ($elementId !== null) $filter['ID'] = $elementId;
    $rows = CIBlockElement::GetList(['ID' => 'ASC'], $filter, false, false,
        ['ID', 'XML_ID', 'NAME', 'ACTIVE', 'DETAIL_TEXT']);
    while ($row = $rows->Fetch()) {
        $id = $row['XML_ID'];
        if (!EventHubContentGuards::isValidExternalId($id) || isset($events[$id])
            || !in_array($row['ACTIVE'], ['Y', 'N'], true)) {
            throw new RuntimeException('Недостоверный идентификатор или признак публикации мероприятия, ID элемента: '.(int)$row['ID']);
        }
        $published = $row['ACTIVE'] === 'Y';
        $values = $programEn = [];
        $props = CIBlockElement::GetProperty($blocks['events'], $row['ID'], ['sort' => 'asc', 'value_id' => 'asc'],
            $published ? ['ACTIVE' => 'Y'] : ['ACTIVE' => 'Y', 'CODE' => 'ORGANIZER_ID']);
        while ($prop = $props->Fetch()) {
            if ($prop['VALUE'] !== null && $prop['VALUE'] !== '') {
                $values[$prop['CODE']][] = $prop['CODE'] === 'CATALOG_POSTER' ? $prop['VALUE_XML_ID'] : $prop['VALUE'];
                if ($prop['CODE'] === 'PROGRAM') {
                    $text = trim((string) ($prop['DESCRIPTION'] ?? ''));
                    $programEn[] = $text === '' ? null : $text;
                }
            }
        }
        $assignment = ['organizerId' => $values['ORGANIZER_ID'][0] ?? null, 'assignmentVersion' => $snapshot];
        if (!$published) {
            $events[$id] = [...$assignment, 'id'=>$id, 'published'=>false, 'publicationOnly'=>true];
            continue;
        }
        $capacity = $values['HALL_CAPACITY'][0] ?? null;
        if ($capacity !== null && filter_var($capacity, FILTER_VALIDATE_INT, ['options' => ['min_range' => 0]]) === false) {
            throw new RuntimeException('Некорректная вместимость зала.');
        }
        $opens = $values['REGISTRATION_OPENS'][0] ?? null;
        if ($opens !== null) {
            $local = DateTimeImmutable::createFromFormat('!Y-m-d H:i', $opens, new DateTimeZone($values['TIMEZONE'][0] ?? ''));
            if (!$local || $local->format('Y-m-d H:i') !== $opens) {
                throw new RuntimeException('Некорректное время открытия записи.');
            }
            $opens = $local->format(DateTimeInterface::ATOM);
        }
        $en = [];
        foreach (['title'=>'TITLE_EN', 'description'=>'DESCRIPTION_EN', 'city'=>'CITY_EN', 'theme'=>'THEME_EN'] as $key => $code) {
            $text = trim((string) ($values[$code][0] ?? ''));
            if ($text !== '' && ($key !== 'theme' || isset($values['THEME'][0]))) $en[$key] = $text;
        }
        $venueEn = $englishNames['venues'][$values['VENUE'][0] ?? ''] ?? null;
        if ($venueEn !== null) $en['venue'] = $venueEn;
        $speakersEn = array_map(fn ($id) => $englishNames['speakers'][$id] ?? null, $values['SPEAKERS'] ?? []);
        foreach (['program'=>$programEn, 'speakers'=>$speakersEn] as $key => $items) {
            if (array_filter($items, fn ($v) => $v !== null)) $en[$key] = $items;
        }
        $price = $values['PRICE'][0] ?? null;
        if ($price !== null) {
            $price = EventHubContentGuards::exactPrice((string)$price);
            if ($price === null) {
                throw new RuntimeException('Цена содержит долю копейки или имеет неверный формат.');
            }
        }
        $events[$id] = [
            ...$assignment,
            'id' => $row['XML_ID'], 'published' => $row['ACTIVE'] === 'Y', 'title' => $row['NAME'],
            'city' => $values['CITY'][0] ?? null, 'startsAt' => $values['STARTS_AT'][0] ?? null,
            ...(!isset($values['THEME'][0]) ? [] : ['theme' => $values['THEME'][0]]),
            'timezone' => $values['TIMEZONE'][0] ?? null, 'description' => $row['DETAIL_TEXT'],
            'venue' => $names['venues'][$values['VENUE'][0] ?? ''] ?? null,
            'program' => $values['PROGRAM'] ?? [],
            'hallCapacity' => $capacity === null ? null : (int) $capacity,
            'price' => $price,
            'catalogPoster' => $values['CATALOG_POSTER'][0] ?? null,
            'registrationOpensAt' => $opens,
            'streamUrl' => $values['STREAM_URL'][0] ?? null,
            'format' => match ($values['EVENT_FORMAT'][0] ?? null) {
                'очный' => 'onsite', 'онлайн' => 'online', 'гибридный' => 'hybrid', null => null,
                default => throw new RuntimeException('Неизвестный формат мероприятия.'),
            },
            'speakers' => array_map(fn ($id) => $names['speakers'][$id] ?? null, $values['SPEAKERS'] ?? []),
            ...($en ? ['translations' => ['en' => $en]] : []),
        ];
    }
    foreach ($events as &$event) {
        $content = $event;
        unset($content['assignmentVersion']);
        $event['contentRevision'] = hash('sha256',json_encode($content,JSON_THROW_ON_ERROR));
    }
    unset($event);
    return array_values($events);
}

if (realpath($_SERVER['SCRIPT_FILENAME']) !== __FILE__) return;
try {
    $_SERVER['DOCUMENT_ROOT'] = '/www';
    require_once '/www/bitrix/modules/main/include/prolog_before.php';
    if (!\Bitrix\Main\Loader::includeModule('iblock')) {
        throw new RuntimeException('Модуль инфоблоков недоступен.');
    }
    require_once __DIR__.'/export-snapshot.php';
    \Bitrix\Main\Application::getInstance()->getConnectionPool()->useMasterOnly(true);
    $db = \Bitrix\Main\Application::getConnection();
    $id = $argv[1] ?? null;
    if ($id !== null && !ctype_digit($id)) throw new RuntimeException('Неверный ID.');
    $version = eventHubBeginSnapshot($db, $id === null);
    try {
        $rows = eventHubExportRows($version, $id === null ? null : (int)$id);
        $packet = !$rows && $id === null ? ['assignmentVersion'=>$version, 'events'=>[]] : $rows;
        $json = json_encode($packet, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
    } finally {
        $db->queryExecute('ROLLBACK');
    }
    echo $json, "\n";
} catch (Throwable $error) {
    fwrite(STDERR, "Не удалось выгрузить мероприятия: {$error->getMessage()}\n");
    exit(1);
}
