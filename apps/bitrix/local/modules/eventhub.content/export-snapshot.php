<?php

use Bitrix\Main\DB\Connection;

const EVENTHUB_EXPORT_BASE = 4000000000000000000;

function eventHubInstallExportCounter(?Connection $db = null): void
{
    $db ??= \Bitrix\Main\Application::getConnection();
    $db->queryExecute('CREATE TABLE IF NOT EXISTS eventhub_export_counter (
        singleton TINYINT PRIMARY KEY CHECK (singleton=1), version BIGINT NOT NULL
    ) ENGINE=InnoDB');
    $bad = $db->query("SELECT TABLE_NAME FROM information_schema.TABLES
        WHERE TABLE_SCHEMA=DATABASE() AND (LEFT(TABLE_NAME,8)='b_iblock' OR TABLE_NAME='eventhub_export_counter')
        AND ENGINE<>'InnoDB' LIMIT 1")->fetch();
    if ($bad) throw new RuntimeException('Для снимков требуется InnoDB: '.$bad['TABLE_NAME']);
    $db->queryExecute('INSERT INTO eventhub_export_counter VALUES (1,'.EVENTHUB_EXPORT_BASE.')
        ON DUPLICATE KEY UPDATE singleton=1');
}

function eventHubBeginSnapshot(Connection $db, bool $full): int
{
    if ((int)$db->query('SELECT @@autocommit AS enabled')->fetch()['enabled'] !== 1) {
        throw new RuntimeException('Для снимка нужен отдельный сеанс с autocommit.');
    }
    // MySQL отклоняет SET TRANSACTION без SESSION внутри открытой транзакции.
    $db->queryExecute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    if ($full && (int)$db->query("SELECT GET_LOCK('eventhub.export.snapshot', 4) AS acquired")->fetch()['acquired'] !== 1) {
        throw new RuntimeException('Не удалось начать снимок за отведённое время.');
    }
    try {
        if ($full) {
            $db->queryExecute('UPDATE eventhub_export_counter SET version=version+1 WHERE singleton=1');
        }
        $db->queryExecute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        $db->queryExecute('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
        if (!$full) return 0;
        $version = $db->query('SELECT version FROM eventhub_export_counter WHERE singleton=1')->fetch()['version'] ?? null;
        if (PHP_INT_SIZE !== 8 || (int)$version <= EVENTHUB_EXPORT_BASE) {
            throw new RuntimeException('Счётчик версии не установлен или повреждён.');
        }
        return (int)$version;
    } finally {
        if ($full) $db->queryExecute("DO RELEASE_LOCK('eventhub.export.snapshot')");
    }
}
