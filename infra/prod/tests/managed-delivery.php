<?php
if (PHP_SAPI !== 'cli' || getenv('MANAGED_DELIVERY_TEST') !== '1') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
if (!\Bitrix\Main\Loader::includeModule('iblock')) exit(3);
$blocks = CIBlock::GetList([], ['TYPE' => 'eventhub', 'CHECK_PERMISSIONS' => 'N']);
$ids = [];
while ($block = $blocks->Fetch()) {
    $code = $block['CODE'];
    if (isset($ids[$code])) throw new RuntimeException('Повтор инфоблока');
    $ids[$code] = [];
    $rows = CIBlockElement::GetList(['ID' => 'ASC'], ['IBLOCK_ID' => $block['ID']], false, false, ['ID', 'XML_ID']);
    while ($row = $rows->Fetch()) {
        if (isset($ids[$code][$row['XML_ID']])) throw new RuntimeException('Повтор внешнего кода');
        $ids[$code][$row['XML_ID']] = $row['ID'];
    }
}
if (getenv('TEST_TITLE') !== false) {
    $element = new CIBlockElement();
    if (!$element->Update($ids['events']['print-studio'], ['NAME' => getenv('TEST_TITLE')])) {
        throw new RuntimeException($element->LAST_ERROR);
    }
    // Удаление мероприятия запрещено модулем. Удаляем площадку неопубликованного черновика.
    if (!CIBlockElement::Delete($ids['venues']['workshop'])) throw new RuntimeException('Не удалена площадка');
} else {
    $admin = CUser::GetByLogin('admin')->Fetch();
    if (!$admin || !$admin['PASSWORD']) throw new RuntimeException('Нет реквизитов администратора');
    $groups = CUser::GetUserGroup($admin['ID']);
    sort($groups);
    echo json_encode(['ids' => $ids, 'admin' => [$admin['ID'], $admin['EMAIL'], $admin['ACTIVE'],
        hash('sha256', $admin['PASSWORD']), $groups]], JSON_THROW_ON_ERROR);
}
