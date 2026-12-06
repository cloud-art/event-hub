<?php

final class EventHubContentGuards
{
    public static function isValidExternalId(mixed $id): bool
    {
        return is_string($id) && preg_match('/^[a-z0-9-]+$/D', $id) === 1;
    }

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
        $row = CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'ID'=>$id], false, false, ['XML_ID'])->Fetch();
        if ($row && !self::isValidExternalId($row['XML_ID'])) {
            $status = "Мероприятие ID $id: внешний код не поддерживается экспортом.";
        } elseif ($base && $token) {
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

    private const TERMS = ['PRICE','REGISTRATION_OPENS','TIMEZONE','EVENT_FORMAT','HALL_CAPACITY'];

    public static function exactPrice(string $price): ?string
    {
        return preg_match('/^([0-9]+(?:\.[0-9]{1,2})?)0*$/D', $price, $parts)
            ? $parts[1] : null;
    }

    public static function capacityError($format, $capacity): ?string
    {
        if ($format === 'онлайн' && (string)$capacity === '') return null;
        return filter_var($capacity, FILTER_VALIDATE_INT, ['options'=>['min_range'=>0]]) === false
            ? 'Укажите целую неотрицательную вместимость зала.' : null;
    }

    public static function termErrors(array $terms): array
    {
        $errors = [];
        if (self::exactPrice((string)($terms['PRICE'] ?? '')) === null) {
            $errors['PRICE'] = 'Укажите цену в рублях с точностью до копейки (0 для бесплатного участия).';
        }
        $format = $terms['EVENT_FORMAT'] ?? '';
        if (!in_array($format, ['очный','онлайн','гибридный'], true)) {
            $errors['EVENT_FORMAT'] = 'Укажите формат: очный, онлайн или гибридный.';
        }
        if (($error = self::capacityError($format, $terms['HALL_CAPACITY'] ?? '')) !== null) {
            $errors['HALL_CAPACITY'] = $error;
        }
        $opens = (string)($terms['REGISTRATION_OPENS'] ?? '');
        $zone = $terms['TIMEZONE'] ?? '';
        $date = in_array($zone, DateTimeZone::listIdentifiers(), true) && !str_contains($opens, "\0")
            ? DateTimeImmutable::createFromFormat('!Y-m-d H:i', $opens, new DateTimeZone($zone)) : false;
        if (!$date || $date->format('Y-m-d H:i') !== $opens) {
            $errors['REGISTRATION_OPENS'] = 'Укажите время открытия записи и часовой пояс мероприятия.';
        }
        return $errors;
    }

    public static function beforeSave(&$fields)
    {
        $block = $fields['IBLOCK_ID'] ?? (isset($fields['ID']) ? CIBlockElement::GetIBlockByID($fields['ID']) : null);
        if (!$block || CIBlock::GetArrayByID($block,'IBLOCK_TYPE_ID') !== 'eventhub'
            || CIBlock::GetArrayByID($block,'CODE') !== 'events') return true;
        $id = $fields['ID'] ?? null;
        $row = $id ? CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'ID'=>$id], false, false, ['XML_ID','ACTIVE'])->Fetch() : null;
        if ($id && (!$row || (array_key_exists('XML_ID', $fields) && (string)$fields['XML_ID'] !== (string)$row['XML_ID']))) {
            $GLOBALS['APPLICATION']->ThrowException('Нельзя изменить внешний код существующего мероприятия.');
            return false;
        }
        if (!$id && isset($fields['XML_ID']) && $fields['XML_ID'] !== '') {
            if (!self::isValidExternalId($fields['XML_ID'])) {
                $GLOBALS['APPLICATION']->ThrowException('Недопустимый внешний код: используйте строчные латинские буквы, цифры и дефис.');
                return false;
            }
            if (CIBlockElement::GetList([], ['IBLOCK_ID'=>$block,'=XML_ID'=>$fields['XML_ID']], false, false, ['ID'])->Fetch()) {
                $GLOBALS['APPLICATION']->ThrowException('Мероприятие с таким внешним кодом уже существует.');
                return false;
            }
        }
        $published = ($fields['ACTIVE'] ?? $row['ACTIVE'] ?? 'Y') === 'Y';
        $input = $fields['PROPERTY_VALUES'] ?? [];
        if (!$input && $row && (!$published || $row['ACTIVE'] === 'Y')) return true;
        $stored = $terms = [];
        $props = $id ? CIBlockElement::GetProperty($block, $id, [], [])
            : CIBlockProperty::GetList([], ['IBLOCK_ID'=>$block]);
        while ($prop = $props->Fetch()) {
            $code = $prop['CODE'];
            if (!in_array($code, self::TERMS, true)) continue;
            $stored[$code] = (string)($prop['VALUE'] ?? '');
            // Непустой PROPERTY_VALUES в Update заменяет весь набор активных свойств.
            $raw = $input[$code] ?? $input[$prop['ID']] ?? '';
            if (is_array($raw) && !array_key_exists('VALUE', $raw)) $raw = reset($raw);
            $terms[$code] = !$input ? $stored[$code] : (string)(is_array($raw) ? ($raw['VALUE'] ?? '') : $raw);
        }
        $oldErrors = $row && $row['ACTIVE'] === 'Y' ? self::termErrors($stored) : [];
        foreach (self::termErrors($terms) as $code=>$message) {
            if (!$published && (!in_array($code, ['PRICE','EVENT_FORMAT'], true) || ($terms[$code] ?? '') === '')) continue;
            if (isset($oldErrors[$code]) && ($terms[$code] ?? '') === ($stored[$code] ?? '')
                && ($code !== 'REGISTRATION_OPENS' || ($terms['TIMEZONE'] ?? '') === ($stored['TIMEZONE'] ?? ''))) continue;
            $GLOBALS['APPLICATION']->ThrowException($message);
            return false;
        }
        return true;
    }
}
