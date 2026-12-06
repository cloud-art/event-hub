<?php

namespace App\Registration;

final class RegistrationParticipants
{
    public static function parse(array $rows): array
    {
        if (!array_is_list($rows) || !$rows || count($rows) > 10) {
            throw new \InvalidArgumentException('Некорректный состав группы.');
        }
        $participants = [];
        $modes = [];
        foreach ($rows as $row) {
            $email = $row['email'] ?? null;
            $name = $row['name'] ?? null;
            $mode = $row['mode'] ?? null;
            if (!is_string($name) || trim($name) === '' || !is_string($email) || !filter_var($email, FILTER_VALIDATE_EMAIL)
                || !in_array($mode, ['hall', 'online'], true)) {
                throw new \InvalidArgumentException('Некорректные данные участника.');
            }
            $emailKey = strtolower($email);
            if (isset($modes[$emailKey])) {
                throw new \DomainException('duplicate');
            }
            $modes[$emailKey] = $mode;
            $participants[] = [trim($name), $email, $mode];
        }
        return [$participants, $modes];
    }
}
