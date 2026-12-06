<?php

namespace App\Registration;

final class PaymentUuid
{
    public static function canonical(mixed $value): ?string
    {
        return is_string($value) && preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $value)
            ? strtolower($value) : null;
    }
}
