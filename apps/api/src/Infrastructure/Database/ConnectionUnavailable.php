<?php

namespace App\Infrastructure\Database;

/**
 * Подключение к PostgreSQL невозможно. Сообщение не содержит DSN, адрес сервера, пользователя и пароль.
 */
final class ConnectionUnavailable extends \RuntimeException
{
}
