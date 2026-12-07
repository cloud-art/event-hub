<?php

namespace App\Account;

/**
 * Конфигурация модуля Account: единственное место, где модуль читает окружение.
 *
 * Как и ConnectionFactory, значения читаются при каждом обращении, а не при создании сервиса:
 * в HTTP и в фоновом процессе окружение не меняется, а тесты задают его через putenv
 * после сборки контейнера. Контейнер передаёт сервис классам модуля; переходные статические
 * фасады (VerifiedSession::handle, AccountOrigin::browserOrigin/allowed) создают его сами.
 */
final class AccountConfig
{
    /** Публичный адрес сайта для cookie-сессий, CORS и ссылки подтверждения (ACCOUNT_WEB_ORIGIN). */
    public function webOrigin(): string
    {
        return (string) getenv('ACCOUNT_WEB_ORIGIN');
    }

    /** Адрес сайта для ссылок восстановления доступа (ACCOUNT_RECOVERY_WEB_ORIGIN); пустой — восстановление выключено. */
    public function recoveryWebOrigin(): string
    {
        return (string) getenv('ACCOUNT_RECOVERY_WEB_ORIGIN');
    }

    /** Вход с http://localhost разрешён только в APP_ENV=local при ACCOUNT_LOCALHOST_LOGIN=1. */
    public function localhostLogin(): bool
    {
        return getenv('APP_ENV') === 'local' && getenv('ACCOUNT_LOCALHOST_LOGIN') === '1';
    }

    /** Псевдоним 127.0.0.1 для localhost-адреса сайта (EVENTHUB_DEV_ALIASES=1). */
    public function devAliases(): bool
    {
        return getenv('EVENTHUB_DEV_ALIASES') === '1';
    }

    /** SMTP для писем подтверждения и восстановления (SMTP_URL). */
    public function smtpUrl(): string
    {
        return getenv('SMTP_URL') ?: 'smtp://smtp:1025';
    }

    /** Адрес отправителя писем (MAIL_FROM). */
    public function mailFrom(): string
    {
        return getenv('MAIL_FROM') ?: 'eventhub@eventhub.invalid';
    }

    /** Публичный адрес страницы оплаты шлюза для ссылок оплаты в кабинете (GATEWAY_PUBLIC_ORIGIN). */
    public function gatewayPublicOrigin(): string
    {
        return (string) getenv('GATEWAY_PUBLIC_ORIGIN');
    }
}
