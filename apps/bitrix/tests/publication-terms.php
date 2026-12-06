<?php

require_once __DIR__.'/../local/modules/eventhub.content/guards.php';

foreach (['125.000'=>'125.00','125.00'=>'125.00','0'=>'0','1200'=>'1200','1.2300'=>'1.23','125.001'=>null] as $input=>$expected) {
    if (EventHubContentGuards::exactPrice((string)$input) !== $expected) throw new RuntimeException("Неверная цена: $input");
}
echo "Точное представление цены: 6 сценариев прошли.\n";

$base = ['PRICE'=>'0','EVENT_FORMAT'=>'очный','HALL_CAPACITY'=>'0','TIMEZONE'=>'Europe/Moscow',
    'REGISTRATION_OPENS'=>'2027-03-01 09:00'];
foreach ([
    [[], []],
    [['PRICE'=>'125.000'], []],
    [['PRICE'=>'125.00'], []],
    [['PRICE'=>'125.001'], ['PRICE']],
    [['PRICE'=>''], ['PRICE']],
    [['REGISTRATION_OPENS'=>''], ['REGISTRATION_OPENS']],
    [['REGISTRATION_OPENS'=>'2027-02-29 12:00'], ['REGISTRATION_OPENS']],
    [['TIMEZONE'=>''], ['REGISTRATION_OPENS']],
    [['HALL_CAPACITY'=>null], ['HALL_CAPACITY']],
    [['HALL_CAPACITY'=>'1.5'], ['HALL_CAPACITY']],
    [['EVENT_FORMAT'=>'гибридный','HALL_CAPACITY'=>''], ['HALL_CAPACITY']],
    [['EVENT_FORMAT'=>'онлайн','HALL_CAPACITY'=>null], []],
] as [$replace,$errors]) {
    if (array_keys(EventHubContentGuards::termErrors($replace + $base)) !== $errors) {
        throw new RuntimeException('Неожиданный результат: '.json_encode($replace, JSON_UNESCAPED_UNICODE));
    }
}
echo "Условия публикации: 12 сценариев прошли.\n";

// Подставляем только чтение состояния; этот тест не проверяет права пользователя.
class AuditRows {
    public function __construct(private array $rows) {}
    public function Fetch() { return array_shift($this->rows); }
}
class CIBlock {
    public static function GetArrayByID($block,$field) { return $field === 'CODE' ? 'events' : 'eventhub'; }
}
class CIBlockElement {
    public static array $values;
    public static string $xmlId = 'event';
    public static string $active = 'Y';
    public static function GetIBlockByID($id) { return 1; }
    public static function GetList(...$args) { return new AuditRows([['XML_ID'=>self::$xmlId,'ACTIVE'=>self::$active]]); }
    public static function GetProperty(...$args) {
        $rows = [];
        foreach (self::$values as $code=>$value) $rows[] = ['ID'=>count($rows)+1,'CODE'=>$code,'VALUE'=>$value];
        return new AuditRows($rows);
    }
}
class CIBlockElementRights {
    public static function UserHasRightTo(...$args) { return true; }
}
$APPLICATION = new class {
    public function ThrowException($message) {}
    public function GetCurPage() { return '/bitrix/admin/iblock_element_edit.php'; }
};
$cases = [
    ['Y', $base, ['NAME'=>'Название'], true],
    ['Y', $base, ['XML_ID'=>'event'], true],
    ['Y', $base, ['XML_ID'=>'different'], false],
    ['N', $base, ['XML_ID'=>'different','ACTIVE'=>'N'], false],
    ['Y', $base, ['PROPERTY_VALUES'=>['PRICE'=>'0']], false],
    ['Y', $base, ['PROPERTY_VALUES'=>[1=>[['VALUE'=>'125.001']]] + array_diff_key($base,['PRICE'=>1])], false],
    ['Y', $base, ['PROPERTY_VALUES'=>[1=>[['VALUE'=>'125.000']]] + array_diff_key($base,['PRICE'=>1])], true],
    ['Y', ['PRICE'=>''] + $base, ['NAME'=>'Название','ACTIVE'=>'Y'], true],
    ['Y', ['PRICE'=>''] + $base, ['ACTIVE'=>'N'], true],
    ['N', ['PRICE'=>''] + $base, ['ACTIVE'=>'Y'], false],
    ['N', ['HALL_CAPACITY'=>''] + $base, ['ACTIVE'=>'Y'], false],
    ['N', $base, ['ACTIVE'=>'Y'], true],
    ['N', $base, ['PROPERTY_VALUES'=>['PRICE'=>'']], true],
];
foreach ($cases as $index=>[$active,$values,$fields,$expected]) {
    CIBlockElement::$active = $active;
    CIBlockElement::$values = $values;
    $fields += ['ID'=>1,'IBLOCK_ID'=>1];
    if (EventHubContentGuards::beforeSave($fields) !== $expected) {
        throw new RuntimeException("Неожиданный результат сохранения: $index");
    }
}
echo "Обработчик сохранения: ".count($cases)." сценариев прошли.\n";

foreach (['event-123', '0', 'BAD', 'событие', 'bad/id', "bad\n", '', null, 123] as $id) {
    if (EventHubContentGuards::isValidExternalId($id) !== in_array($id, ['event-123', '0'], true)) {
        throw new RuntimeException('Неверная проверка внешнего кода.');
    }
}
CIBlockElement::$xmlId = 'old/code';
$_GET['ID'] = 17;
$form = (object)['tabs'=>[]];
EventHubContentGuards::addDeliveryTab($form);
if (!str_contains($form->tabs[0]['CONTENT'], 'ID 17: внешний код не поддерживается экспортом.')) {
    throw new RuntimeException('Нет диагностики прежнего кода.');
}
echo "Формат внешнего кода и диагностика прежнего кода проверены.\n";
