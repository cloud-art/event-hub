<?php

namespace App\Account;

/**
 * Проверка Origin браузера и публичных адресов сайта.
 *
 * Сервис контейнера (forBrowser, permits): его получают модуль Account, SessionGuard, ConfirmationDelivery
 * и PaidCheckoutHandler. Статические фасады browserOrigin/allowed удалены в refactor-api-payments-module.
 */
final class AccountOrigin
{
    public function __construct(private AccountConfig $config)
    {
    }

    /**
     * Единственный заголовок Origin, совпадающий с адресом сайта, или null.
     */
    public function forBrowser(array $headers): ?string
    {
        $site = $this->config->webOrigin();
        if (!$site || !$this->permits($site) || count($headers) !== 1) {
            return null;
        }
        if ($headers === [$site]) {
            return $site;
        }
        if ($this->config->devAliases() && str_starts_with($site, 'http://localhost:')) {
            $alias = str_replace('localhost', '127.0.0.1', $site);
            if ($headers === [$alias]) {
                return $alias;
            }
        }
        return null;
    }

    public function permits(string $origin): bool
    {
        return (bool) preg_match('~^https://[a-zA-Z0-9.-]+(:[0-9]+)?$~D', $origin)
            || ($this->config->localhostLogin()
                && preg_match('~^http://(?:localhost|127\.0\.0\.1):([1-9][0-9]{0,4})$~D', $origin, $port)
                && (int) $port[1] <= 65535);
    }
}
