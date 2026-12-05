<?php

final class EventHubContentGuards
{
    public static function addDeliveryTab(&$form)
    {
        global $APPLICATION;
        if (basename($APPLICATION->GetCurPage()) !== 'iblock_element_edit.php') return;
        $id = (int)($_GET['ID'] ?? 0);
        if ($id < 1) return;
        $block = CIBlockElement::GetIBlockByID($id);
        if (!$block || CIBlock::GetArrayByID($block,'IBLOCK_TYPE_ID') !== 'eventhub'
            || CIBlock::GetArrayByID($block,'CODE') !== 'events' || !CIBlockElementRights::UserHasRightTo($block,$id,'element_read')) return;
        $status = 'Результат доставки неизвестен.';
        $base = getenv('EVENTHUB_STATUS_API');
        $token = getenv('BITRIX_STATUS_TOKEN');
        if ($base && $token) {
            exec('timeout 6 php83 -d short_open_tag=On '.escapeshellarg(__DIR__.'/export.php').' '.$id,$lines,$code);
            $card = $code === 0 ? (json_decode(implode("\n",$lines),true)[0] ?? null) : null;
            if (isset($card['id'],$card['contentRevision'])) {
                $response = @file_get_contents(rtrim($base,'/').'/internal/bitrix/import-status/'.rawurlencode($card['id']),false,
                    stream_context_create(['http'=>['timeout'=>2,'follow_location'=>0,'header'=>"Authorization: Bearer $token\r\n"]]));
                $result = $response === false ? null : json_decode($response,true);
                if (is_array($result) && array_key_exists('revision',$result)) {
                    $status = $result['revision'] === $card['contentRevision'] ? 'Изменение применено.' : 'Текущая версия ещё не применена.';
                }
            }
        }
        $form->tabs[] = ['DIV'=>'eventhub_sync','TAB'=>'Доставка на сайт','TITLE'=>'Доставка на сайт',
            'CONTENT'=>'<tr><td colspan="2">'.htmlspecialchars($status).'</td></tr>'];
    }

    public static function beforeDelete($id)
    {
        $block = CIBlockElement::GetIBlockByID($id);
        if ($block && CIBlock::GetArrayByID($block, 'IBLOCK_TYPE_ID') === 'eventhub'
            && CIBlock::GetArrayByID($block, 'CODE') === 'events') {
            $GLOBALS['APPLICATION']->ThrowException('Мероприятие нельзя удалить. Снимите его с публикации.');
            return false;
        }
        return true;
    }

    public static function beforeSave(&$fields)
    {
        $block = $fields['IBLOCK_ID'] ?? (isset($fields['ID']) ? CIBlockElement::GetIBlockByID($fields['ID']) : null);
        if (!$block || CIBlock::GetArrayByID($block,'IBLOCK_TYPE_ID') !== 'eventhub'
            || CIBlock::GetArrayByID($block,'CODE') !== 'events' || !isset($fields['PROPERTY_VALUES'])) return true;
        foreach (['PRICE','EVENT_FORMAT'] as $code) {
            $property = CIBlockProperty::GetList([], ['IBLOCK_ID'=>$block,'CODE'=>$code])->Fetch();
            if (!$property) continue;
            $input = $fields['PROPERTY_VALUES'][$property['ID']] ?? $fields['PROPERTY_VALUES'][$code] ?? null;
            if ($input === null) continue;
            foreach (is_array($input) && !array_key_exists('VALUE',$input) ? $input : [$input] as $entry) {
                $value = is_array($entry) ? ($entry['VALUE'] ?? '') : $entry;
                if ($value === null || $value === '') continue;
                if ($code === 'PRICE' && !preg_match('/^[0-9]+(?:\.[0-9]{1,2}0*)?$/D',(string)$value)) {
                    $GLOBALS['APPLICATION']->ThrowException('Укажите цену в рублях с точностью до копейки.');
                    return false;
                }
                if ($code === 'EVENT_FORMAT' && !in_array($value,['очный','онлайн','гибридный'],true)) {
                    $GLOBALS['APPLICATION']->ThrowException('Укажите формат: очный, онлайн или гибридный.');
                    return false;
                }
            }
        }
        return true;
    }
}
