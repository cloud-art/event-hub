<?php

namespace App\Registration;

use GuzzleHttp\Client;
use GuzzleHttp\ClientInterface;

/**
 * Конфигурация платёжного шлюза: единственное место, где платёжный модуль читает GATEWAY_*.
 *
 * Как AccountConfig и ConnectionFactory, значения читаются при каждом обращении: ошибка конфигурации
 * не мешает контейнеру подняться, а проверки остаются там, где были до переноса (ответ 503 payment_unavailable
 * в PaidCheckoutHandler, отказ запуска команд без GATEWAY_SECRET).
 */
final class GatewayConfig
{
    /** Адрес API шлюза (GATEWAY_URL). */
    public function url(): string
    {
        return (string) getenv('GATEWAY_URL');
    }

    /** Секрет Basic-аутентификации магазина и подписи уведомлений (GATEWAY_SECRET). */
    public function secret(): string
    {
        return (string) getenv('GATEWAY_SECRET');
    }

    /** Идентификатор магазина (GATEWAY_SHOP_ID), по умолчанию eventhub-shop. */
    public function shopId(): string
    {
        return getenv('GATEWAY_SHOP_ID') ?: 'eventhub-shop';
    }

    /** Публичный адрес страницы оплаты (GATEWAY_PUBLIC_ORIGIN). */
    public function publicOrigin(): string
    {
        return (string) getenv('GATEWAY_PUBLIC_ORIGIN');
    }

    /**
     * Клиент шлюза — фабрика сервиса GuzzleHttp\ClientInterface (config/services.yaml).
     *
     * Параметры прежние: base_uri — GATEWAY_URL (обработчики по-прежнему подставляют http://gateway:8080, если он пуст;
     * оформление и ручная сверка проверяют его заранее), Basic-аутентификация магазина. Тайм-ауты, заголовок
     * Idempotency-Key и прочие параметры запроса задают вызывающие классы, как раньше.
     */
    public function client(): ClientInterface
    {
        return new Client(['base_uri' => $this->url() ?: 'http://gateway:8080', 'auth' => [$this->shopId(), $this->secret()]]);
    }
}
