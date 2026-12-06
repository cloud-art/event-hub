<?php

$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db->beginTransaction();
$db->query("SELECT pg_advisory_xact_lock(hashtextextended('eventhub.migrations', 0))");
$db->exec('CREATE TABLE IF NOT EXISTS applied_migrations (name text PRIMARY KEY, digest text NOT NULL)');
$applied = $db->query('SELECT name,digest FROM applied_migrations')->fetchAll(PDO::FETCH_KEY_PAIR);
$save = $db->prepare('INSERT INTO applied_migrations VALUES (?,?)');
foreach (glob(__DIR__.'/../migrations/*.sql') as $path) {
    $name = basename($path);
    $sql = file_get_contents($path);
    $digest = hash('sha256', $sql);
    if (isset($applied[$name])) {
        if ($applied[$name] !== $digest) {
            throw new RuntimeException("Изменилась применённая миграция $name");
        }
        continue;
    }
    $db->exec($sql);
    $save->execute([$name, $digest]);
}
$db->commit();
