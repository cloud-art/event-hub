<?php

namespace App\Registration;

final class FlagSnapshot
{
    public static function validate(string $body): void
    {
        $constraint = ['contextName' => 'name', 'operator' => 'name', 'values?' => ['string'], 'value?' => 'string',
            'inverted?' => 'bool', 'caseInsensitive?' => 'bool'];
        $variant = ['name' => 'name', 'weight' => 'int', 'stickiness?' => 'string',
            'payload?' => ['type' => 'string', 'value' => 'string'],
            'overrides?' => [['contextName' => 'name', 'values' => ['string']]]];
        $strategy = ['name' => 'name', 'parameters?' => 'parameters', 'constraints?' => [$constraint],
            'segments?' => ['segmentId'], 'variants?' => [$variant]];
        $feature = ['name' => 'name', 'enabled' => 'bool', 'strategies' => [$strategy], 'variants?' => [$variant],
            'impressionData?' => 'bool', 'dependencies?' => [['feature' => 'name', 'enabled?' => 'bool', 'variants?' => ['string']]]];
        $data = json_decode($body, flags: JSON_THROW_ON_ERROR);
        self::check($data, ['features' => [$feature], 'segments?' => [['id' => 'int', 'constraints' => [$constraint]]]]);
        $names = array_column($data->features, 'name');
        if (count($names) !== count(array_unique($names))) {
            throw new \UnexpectedValueException('Повтор имени флага Unleash');
        }
    }

    // Проверяем только поля, которые читает SDK. JSON-объект не равнозначен списку, даже пустому.
    private static function check(mixed $value, array|string $shape): void
    {
        if (is_array($shape) && array_is_list($shape) && is_array($value)) {
            foreach ($value as $item) {
                self::check($item, $shape[0]);
            }
            return;
        }
        if (is_array($shape) && !array_is_list($shape) && $value instanceof \stdClass) {
            foreach ($shape as $field => $type) {
                $name = rtrim($field, '?');
                if ($field !== $name && !isset($value->$name)) {
                    continue;
                }
                self::check($value->$name ?? null, $type);
            }
            return;
        }
        if ($shape === 'parameters' && $value instanceof \stdClass) {
            foreach (get_object_vars($value) as $parameter) {
                self::check($parameter, 'string');
            }
            return;
        }
        if (!match ($shape) {
            'bool' => is_bool($value),
            'int' => is_int($value),
            'segmentId' => is_int($value) || (is_string($value) && ctype_digit($value)),
            'string' => is_string($value),
            'name' => is_string($value) && trim($value) !== '',
            default => false,
        }) {
            throw new \UnexpectedValueException('Неверная структура снимка Unleash');
        }
    }
}
