<?php

namespace App\Infrastructure\Database;

/**
 * Единственная точка конфигурации подключения к PostgreSQL.
 *
 * DB_DSN, DB_USER и DB_PASSWORD читаются в момент подключения, а не при создании сервиса;
 * PGOPTIONS libpq читает из окружения процесса тогда же. Поэтому тест или команда может
 * задать переменные (например, search_path через putenv) после сборки контейнера.
 */
final class ConnectionFactory
{
    private ?\PDO $connection = null;

    /**
     * Общее соединение: создаётся при первом обращении и переиспользуется до reset().
     */
    public function connection(): \PDO
    {
        return $this->connection ??= $this->open();
    }

    /**
     * Забыть общее соединение, например после его потери; следующее обращение подключится заново.
     */
    public function reset(): void
    {
        $this->connection = null;
    }

    /**
     * Новое соединение с текущими значениями переменных окружения.
     *
     * @throws ConnectionUnavailable
     */
    public function open(): \PDO
    {
        $dsn = getenv('DB_DSN');
        if ($dsn === false || $dsn === '') {
            throw new ConnectionUnavailable('Не задано подключение к БД: переменная DB_DSN пуста.');
        }
        try {
            return new \PDO($dsn, (string) getenv('DB_USER'), (string) getenv('DB_PASSWORD'));
        } catch (\PDOException $error) {
            // Текст драйвера содержит адрес сервера и пользователя: наружу передаётся только SQLSTATE.
            throw new ConnectionUnavailable(sprintf('Нет подключения к БД (SQLSTATE %s).', self::sqlState($error)));
        }
    }

    /**
     * Пятизначный SQLSTATE: у ошибки подключения getCode() возвращает код драйвера, а не SQLSTATE.
     */
    public static function sqlState(\PDOException $error): string
    {
        $state = $error->errorInfo[0] ?? null;
        if (is_string($state) && preg_match('/^[0-9A-Z]{5}$/D', $state)) {
            return $state;
        }
        return preg_match('/SQLSTATE\[([0-9A-Z]{5})\]/', $error->getMessage(), $match) ? $match[1] : 'неизвестен';
    }
}
