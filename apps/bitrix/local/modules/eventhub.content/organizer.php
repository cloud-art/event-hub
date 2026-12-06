<?php

require $_SERVER['DOCUMENT_ROOT'].'/bitrix/modules/main/include/prolog_admin_before.php';
header('Cache-Control: private, no-store');
\Bitrix\Main\Loader::includeModule('iblock');
require_once __DIR__.'/guards.php';
$APPLICATION->SetTitle('Мои мероприятия');
$base = getenv('EVENTHUB_STATUS_API');
$token = getenv('BITRIX_STATUS_TOKEN');
$account = null;
if ($USER->IsAuthorized() && $base && $token) {
    $reply = @file_get_contents(rtrim($base,'/').'/internal/bitrix/organizer/'.(int)$USER->GetID(), false,
        stream_context_create(['http'=>['timeout'=>2,'follow_location'=>0,'header'=>"Authorization: Bearer $token\r\n"]]));
    $account = $reply === false ? null : (json_decode($reply,true)['accountId'] ?? null);
}
if (!is_string($account) || !preg_match('/^[1-9][0-9]{0,17}$/D',$account)) {
    http_response_code(403);
    exit('Нет доступа.');
}
$block = CIBlock::GetList([], ['TYPE'=>'eventhub','=CODE'=>'events','CHECK_PERMISSIONS'=>'N'])->Fetch();
if (!$block) { http_response_code(503); exit; }
$filter = ['IBLOCK_ID'=>$block['ID'],'=PROPERTY_ORGANIZER_ID'=>$account,'CHECK_PERMISSIONS'=>'N'];
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!check_bitrix_sessid()) { http_response_code(403); exit; }
    if (array_diff(array_keys($_POST), ['id','capacity','published','sessid'])
        || !ctype_digit((string)($_POST['id'] ?? ''))
        || (array_key_exists('capacity', $_POST) && (!is_string($_POST['capacity'])
            || ($_POST['capacity'] !== '' && filter_var($_POST['capacity'],FILTER_VALIDATE_INT,
                ['options'=>['min_range'=>0,'max_range'=>2147483647]]) === false)))
        || !in_array($_POST['published'] ?? null,['Y','N'],true)) {
        http_response_code(400); exit('Некорректные поля.');
    }
    $id = (int)$_POST['id'];
    $db = \Bitrix\Main\Application::getConnection();
    $db->startTransaction();
    try {
        $db->query("SELECT ID FROM b_iblock_element WHERE ID=$id FOR UPDATE")->fetch();
        if (!CIBlockElement::GetList([], $filter + ['ID'=>$id], false, false, ['ID'])->Fetch()) {
            $db->rollbackTransaction();
            http_response_code(403); exit('Назначение недействительно.');
        }
        $element = new CIBlockElement();
        if (isset($_POST['capacity'])) {
            if ($_POST['capacity'] === '' && $_POST['published'] === 'Y') {
                $format = CIBlockElement::GetProperty($block['ID'],$id,[],['CODE'=>'EVENT_FORMAT'])->Fetch();
                if (($error = EventHubContentGuards::capacityError($format['VALUE'] ?? null, '')) !== null) {
                    $db->rollbackTransaction();
                    http_response_code(422);
                    exit(htmlspecialcharsbx($error));
                }
            }
            CIBlockElement::SetPropertyValuesEx($id,$block['ID'],['HALL_CAPACITY'=>$_POST['capacity'] === '' ? false : $_POST['capacity']]);
        }
        if (!$element->Update($id, ['ACTIVE'=>$_POST['published']])) {
            $db->rollbackTransaction();
            http_response_code(422);
            exit(htmlspecialcharsbx($element->LAST_ERROR));
        }
        $db->commitTransaction();
    } catch (Throwable $error) {
        $db->rollbackTransaction();
        throw $error;
    }
    LocalRedirect('/bitrix/admin/eventhub_organizer.php');
}
require $_SERVER['DOCUMENT_ROOT'].'/bitrix/modules/main/include/prolog_admin_after.php';
$events = CIBlockElement::GetList(['NAME'=>'ASC'], $filter, false, false, ['ID','NAME','ACTIVE','PROPERTY_HALL_CAPACITY']);
while ($row = $events->Fetch()) {
    ?>
    <form method="post">
        <?=bitrix_sessid_post()?>
        <input type="hidden" name="id" value="<?=(int)$row['ID']?>">
        <h3><?=htmlspecialcharsbx($row['NAME'])?></h3>
        <label>Вместимость зала <input type="number" min="0" name="capacity" value="<?=htmlspecialcharsbx((string)$row['PROPERTY_HALL_CAPACITY_VALUE'])?>"></label>
        <label>Публикация <select name="published">
            <option value="Y" <?=$row['ACTIVE']==='Y'?'selected':''?>>Опубликовано</option>
            <option value="N" <?=$row['ACTIVE']==='N'?'selected':''?>>Не опубликовано</option>
        </select></label>
        <button type="submit">Сохранить</button>
    </form>
    <?php
}
require $_SERVER['DOCUMENT_ROOT'].'/bitrix/modules/main/include/epilog_admin.php';
