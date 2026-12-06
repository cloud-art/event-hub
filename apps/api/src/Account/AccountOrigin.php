<?php

namespace App\Account;

final class AccountOrigin
{
    public static function browserOrigin(array $headers): ?string
    {
        $site = getenv('ACCOUNT_WEB_ORIGIN');
        if (!$site || !self::allowed($site) || count($headers) !== 1) {
            return null;
        }
        if ($headers === [$site]) {
            return $site;
        }
        if (getenv('EVENTHUB_DEV_ALIASES') === '1' && str_starts_with($site, 'http://localhost:')) {
            $alias = str_replace('localhost', '127.0.0.1', $site);
            if ($headers === [$alias]) {
                return $alias;
            }
        }
        return null;
    }

    public static function allowed(string $origin): bool
    {
        return (bool) preg_match('~^https://[a-zA-Z0-9.-]+(:[0-9]+)?$~D', $origin)
            || (getenv('APP_ENV') === 'local' && getenv('ACCOUNT_LOCALHOST_LOGIN') === '1'
                && preg_match('~^http://(?:localhost|127\.0\.0\.1):([1-9][0-9]{0,4})$~D', $origin, $port)
                && (int) $port[1] <= 65535);
    }
}
