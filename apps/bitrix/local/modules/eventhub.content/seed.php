<?php

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$_SERVER['DOCUMENT_ROOT'] = '/www';
$seedLock = fopen('/tmp/eventhub-seed.lock', 'c');
if (!$seedLock || !flock($seedLock, LOCK_EX | LOCK_NB)) {
    throw new RuntimeException('Подготовка контента уже выполняется.');
}
require_once '/www/bitrix/modules/main/include/prolog_before.php';

if (!\Bitrix\Main\Loader::includeModule('iblock')) {
    throw new RuntimeException('Модуль инфоблоков недоступен');
}
require __DIR__.'/install-export-counter.php';

$type = 'eventhub';
require_once __DIR__.'/guards.php';
$eventsBlock = CIBlock::GetList([], ['TYPE'=>$type,'=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch();
if ($eventsBlock) {
    $keys = $sessions = [];
    $ambiguous = false;
    $existing = CIBlockElement::GetList([], ['IBLOCK_ID'=>$eventsBlock['ID']], false, false,
        ['ID','XML_ID','NAME','ACTIVE']);
    while ($row = $existing->Fetch()) {
        $id = $row['ID'];
        $key = $row['XML_ID'];
        if (isset($keys[$key])) {
            fwrite(STDERR, "Повтор внешнего кода: элементы {$keys[$key]} и $id.\n");
            $ambiguous = true;
        }
        $keys[$key] = $id;
        $values = [];
        $props = CIBlockElement::GetProperty($eventsBlock['ID'], $id, [], []);
        while ($prop = $props->Fetch()) $values[$prop['CODE']] = $prop['VALUE'];
        $session = $row['NAME']."\0".($values['STARTS_AT'] ?? '');
        if (isset($sessions[$session])) {
            fwrite(STDERR, "Проверьте совпадение названия и начала: элементы {$sessions[$session]} и $id.\n");
        }
        $sessions[$session] = $id;
        if ($row['ACTIVE'] === 'Y' && ($errors = EventHubContentGuards::termErrors($values))) {
            fwrite(STDERR, "Опубликованное мероприятие $id: ".implode(' ', $errors)."\n");
        }
    }
    if ($ambiguous) throw new RuntimeException('Наполнение остановлено до разбора повторяющихся ключей.');
}
$hasType = (bool) CIBlockType::GetByID($type)->Fetch();
$module = 'eventhub.content';
$state = \Bitrix\Main\Config\Option::get($module, 'initial_content', '');
if ($state === '') {
    // Только журнал незавершённой установки разрешает дополнить прежний том.
    $state = getenv('EVENTHUB_MANAGED_SEED') === '1' || (!$hasType && !\Bitrix\Main\ModuleManager::isModuleInstalled($module))
        ? 'pending' : 'done';
    \Bitrix\Main\Config\Option::set($module, 'initial_content', $state);
}
if (!$hasType) {
    $types = new CIBlockType();
    if (!$types->Add(['ID' => $type, 'SECTIONS' => 'N', 'LANG' => [
        'ru' => ['NAME' => 'Контент EventHub'], 'en' => ['NAME' => 'EventHub'],
    ]])) {
        throw new RuntimeException($types->LAST_ERROR);
    }
}

$blocks = [];
foreach (['venues' => 'Площадки', 'speakers' => 'Спикеры', 'events' => 'Мероприятия'] as $code => $name) {
    $existing = CIBlock::GetList([], ['TYPE' => $type, '=CODE' => $code, 'CHECK_PERMISSIONS' => 'N'])->Fetch();
    $block = new CIBlock();
    $blocks[$code] = $existing['ID'] ?? $block->Add([
        'IBLOCK_TYPE_ID' => $type, 'CODE' => $code, 'NAME' => $name, 'SITE_ID' => ['s1'],
    ]);
    if (!$blocks[$code]) {
        throw new RuntimeException($block->LAST_ERROR);
    }
}

if (!\Bitrix\Main\ModuleManager::isModuleInstalled('eventhub.content')) {
    \Bitrix\Main\ModuleManager::registerModule('eventhub.content');
}
foreach (['OnBeforeIBlockElementDelete'=>'beforeDelete','OnBeforeIBlockElementAdd'=>'beforeSave',
    'OnBeforeIBlockElementUpdate'=>'beforeSave'] as $event=>$method) {
    RegisterModuleDependences('iblock',$event,'eventhub.content','EventHubContentGuards',$method);
}
RegisterModuleDependences('main','OnAdminTabControlBegin','eventhub.content','EventHubContentGuards','addDeliveryTab');
if (!copy(__DIR__.'/admin-entry.php', $_SERVER['DOCUMENT_ROOT'].'/bitrix/admin/eventhub_organizer.php')) {
    throw new RuntimeException('Не удалось установить форму организатора.');
}
$APPLICATION->SetFileAccessPermission(['s1','/bitrix/admin/eventhub_organizer.php'], [2=>'R'], false);

$properties = ['events' => [
    'ORGANIZER_ID' => ['Организатор: ID аккаунта EventHub'],
    'CATALOG_POSTER' => ['Афиша в каталоге', 'PROPERTY_TYPE' => 'L', 'VALUES' => [
        ['XML_ID'=>'press','VALUE'=>'Печать'], ['XML_ID'=>'plan','VALUE'=>'План'],
    ]],
    'CITY' => ['Город'], 'THEME' => ['Тема'], 'STARTS_AT' => ['Начало с часовым смещением'],
    'HALL_CAPACITY' => ['Вместимость зала', 'PROPERTY_TYPE' => 'N'],
    'EVENT_FORMAT' => ['Формат: очный, онлайн или гибридный'],
    'PRICE' => ['Цена (0 для бесплатного участия)', 'PROPERTY_TYPE' => 'N'],
    'REGISTRATION_OPENS' => ['Открытие записи в часовом поясе мероприятия (ГГГГ-ММ-ДД ЧЧ:ММ)'],
    'STREAM_URL' => ['Закрытая ссылка на трансляцию'],
    'TITLE_EN' => ['Название (EN)'], 'DESCRIPTION_EN' => ['Описание (EN)', 'ROW_COUNT' => 5],
    'CITY_EN' => ['Город (EN)'], 'THEME_EN' => ['Тема (EN)'],
    'TIMEZONE' => ['Часовой пояс'], 'PROGRAM' => ['Программа', 'MULTIPLE' => 'Y', 'WITH_DESCRIPTION' => 'Y'],
    'VENUE' => ['Площадка', 'PROPERTY_TYPE' => 'E', 'LINK_IBLOCK_ID' => $blocks['venues']],
    'SPEAKERS' => ['Спикеры', 'PROPERTY_TYPE' => 'E', 'MULTIPLE' => 'Y', 'LINK_IBLOCK_ID' => $blocks['speakers']],
], 'venues' => ['NAME_EN' => ['Название (EN)']], 'speakers' => ['NAME_EN' => ['Имя (EN)']]];
foreach ($properties as $block => $definitions) {
    foreach ($definitions as $code => $fields) {
        $existing = CIBlockProperty::GetList([], ['IBLOCK_ID' => $blocks[$block], 'CODE' => $code])->Fetch();
        $property = new CIBlockProperty();
        if ($existing) {
            if ($code === 'PROGRAM' && $existing['WITH_DESCRIPTION'] !== 'Y'
                && !$property->Update($existing['ID'], ['WITH_DESCRIPTION' => 'Y'])) {
                throw new RuntimeException($property->LAST_ERROR);
            }
            continue;
        }
        $name = $fields[0];
        unset($fields[0]);
        if (!$property->Add($fields + ['IBLOCK_ID' => $blocks[$block], 'CODE' => $code, 'NAME' => $name, 'PROPERTY_TYPE' => 'S'])) {
            throw new RuntimeException($property->LAST_ERROR);
        }
    }
}

function ensureElement(int $block, string $id, string $name, array $fields = []): int
{
    $existing = CIBlockElement::GetList([], ['IBLOCK_ID' => $block, '=XML_ID' => $id], false, false, ['ID'])->Fetch();
    if ($existing) {
        return (int) $existing['ID'];
    }
    $element = new CIBlockElement();
    $result = $element->Add($fields + ['IBLOCK_ID' => $block, 'XML_ID' => $id, 'NAME' => $name]);
    if (!$result) {
        throw new RuntimeException($element->LAST_ERROR);
    }
    return (int) $result;
}

if ($state === 'pending') {
    ['venues' => $venues, 'speakers' => $speakers] = require __DIR__.'/seed-keys.php';
    $participation = [
        'print-studio' => ['THEME' => 'Печать', 'EVENT_FORMAT' => 'гибридный', 'HALL_CAPACITY' => 1, 'PRICE' => '0', 'REGISTRATION_OPENS' => '2027-03-01 09:00'],
        'city-archive' => ['THEME' => 'История', 'EVENT_FORMAT' => 'очный', 'HALL_CAPACITY'=>20, 'PRICE'=>'125.00', 'REGISTRATION_OPENS'=>'2027-03-01 09:00'],
        'draft-session' => ['EVENT_FORMAT' => 'онлайн'],
    ];
    foreach (json_decode(file_get_contents('/dist/events.json'), true, flags: JSON_THROW_ON_ERROR) as $event) {
        $venue = $event['venue'];
        ensureElement($blocks['events'], $event['id'], $event['title'], [
            'ACTIVE' => $event['published'] ? 'Y' : 'N', 'DETAIL_TEXT' => $event['description'],
            'PROPERTY_VALUES' => ($participation[$event['id']] ?? []) + [
                'CITY' => $event['city'], 'STARTS_AT' => $event['startsAt'], 'TIMEZONE' => $event['timezone'],
                'PROGRAM' => $event['program'], 'VENUE' => ensureElement($blocks['venues'], $venues[$venue], $venue),
                'SPEAKERS' => array_map(fn ($name) => ensureElement($blocks['speakers'], $speakers[$name], $name), $event['speakers']),
            ],
        ]);
    }
    \Bitrix\Main\Config\Option::set($module, 'initial_content', 'done');
}

if (getenv('EVENTHUB_DEV_REGISTRATION') === '1') {
    $now = new DateTimeImmutable('now', new DateTimeZone('Europe/Moscow'));
    $start = $now->modify('+30 days')->setTime(12, 0)->format(DateTimeInterface::ATOM);
    $generation = (int) \Bitrix\Main\Config\Option::get($module, 'dev_generation', '1');
    $completed = (int) \Bitrix\Main\Config\Option::get($module, 'dev_completed', '0');
    do {
        $suffix = $generation === 1 ? '' : '-'.$generation;
        $free = 'dev-open-meeting'.$suffix;
        $paid = 'dev-paid-meeting'.$suffix;
        $expired = false;
        foreach ([$free, $paid] as $key) {
            $item = CIBlockElement::GetList([], ['IBLOCK_ID'=>$blocks['events'], '=XML_ID'=>$key], false, false, ['ID'])->Fetch();
            if (!$item) {
                if ($generation === $completed) {
                    ++$generation;
                    $expired = true;
                    break;
                }
                continue;
            }
            $date = CIBlockElement::GetProperty($blocks['events'], $item['ID'], [], ['CODE'=>'STARTS_AT'])->Fetch()['VALUE'] ?? '';
            if ($date === '') throw new RuntimeException("Не задано начало встречи $key.");
            if (new DateTimeImmutable($date) <= ($key === $paid ? $now->modify('+15 minutes') : $now)) {
                ++$generation;
                $expired = true;
                break;
            }
        }
    } while ($expired);
    \Bitrix\Main\Config\Option::set($module, 'dev_generation', (string) $generation);
    $venue = CIBlockElement::GetList([], ['IBLOCK_ID'=>$blocks['venues'], '=XML_ID'=>'dev-online'], false, false, ['ID'])->Fetch();
    // Не восстанавливаем удалённую площадку при повторной подготовке встречи.
    if (!$venue && (!isset($keys[$free]) || !isset($keys[$paid]))) {
        $venueKey = $generation === 1 && !isset($keys[$free]) && !isset($keys[$paid]) ? 'dev-online' : 'dev-online-'.$generation;
        $venue = ['ID'=>ensureElement($blocks['venues'], $venueKey, 'Онлайн')];
    }
    ensureElement($blocks['events'], $free, 'Открытая онлайн-встреча', [
        'ACTIVE' => 'Y', 'DETAIL_TEXT' => 'Знакомство с EventHub и ответы на вопросы участников.',
        'PROPERTY_VALUES' => [
            'CITY' => 'Москва', 'VENUE' => $venue['ID'] ?? null,
            'STARTS_AT' => $start, 'TIMEZONE' => 'Europe/Moscow',
            'REGISTRATION_OPENS' => $now->modify('-1 day')->format('Y-m-d H:i'),
            'EVENT_FORMAT' => 'онлайн', 'PRICE' => '0',
        ],
    ]);
    ensureElement($blocks['events'], $paid, 'Платная онлайн-встреча', [
        'ACTIVE'=>'Y', 'DETAIL_TEXT'=>'Демонстрационная встреча для проверки оплаты.',
        'PROPERTY_VALUES'=>['CITY'=>'Москва','VENUE'=>$venue['ID'] ?? null,
            'STARTS_AT'=>$start,'TIMEZONE'=>'Europe/Moscow','REGISTRATION_OPENS'=>$now->modify('-1 day')->format('Y-m-d H:i'),
            'EVENT_FORMAT'=>'онлайн','PRICE'=>'125.00'],
    ]);
    \Bitrix\Main\Config\Option::set($module, 'dev_completed', (string) $generation);
    echo "$free $paid\n";
}
