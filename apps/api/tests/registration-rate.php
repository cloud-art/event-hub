<?php

use App\Registration\RegistrationRateLimit;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$limit = new RegistrationRateLimit($db);
if (($argv[1] ?? '') === 'worker') {
    exit($limit->consume('1'));
}
$schema = 'rate_test_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
$workers = [];
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema -c statement_timeout=10000");
    putenv("PGAPPNAME=$schema");
    foreach (['007_accounts','010_registration_attempts'] as $name) {
        $db->exec(file_get_contents("migrations/$name.sql"));
    }
    $db->exec("INSERT INTO accounts(email,password_hash) VALUES ('one@example.invalid','test'),('two@example.invalid','test')");
    for ($i = 0; $i < 4; ++$i) {
        assert($limit->consume('1') === 0);
    }
    $db->beginTransaction();
    $db->query('SELECT id FROM accounts WHERE id=1 FOR UPDATE')->fetchColumn();
    for ($i = 0; $i < 2; ++$i) {
        $workers[] = proc_open([PHP_BINARY, '-d', 'zend.assertions=1', __FILE__, 'worker'], [], $pipes);
    }
    $until = microtime(true) + 6;
    do {
        $db->query('SELECT pg_stat_clear_snapshot()');
        $waiting = $db->query("SELECT count(*) FROM pg_stat_activity WHERE application_name='$schema' AND wait_event_type='Lock'")->fetchColumn();
        if ($waiting == 2) {
            break;
        }
        usleep(20000);
    } while (microtime(true) < $until);
    $db->commit();
    $results = array_map('proc_close', $workers);
    $workers = [];
    sort($results);
    assert($waiting == 2 && $results[0] === 0 && $results[1] >= 1 && $results[1] <= 60);
    assert($limit->consume('2') === 0);
    assert($db->query('SELECT count(*) FROM registration_attempts WHERE account_id=1')->fetchColumn() == 5);
    $db->exec("UPDATE registration_attempts SET attempted_at=clock_timestamp()-interval '60 seconds'
        WHERE ctid=(SELECT ctid FROM registration_attempts WHERE account_id=1 ORDER BY attempted_at LIMIT 1)");
    assert($limit->consume('1') === 0 && $limit->consume('1') > 0);
    echo "Из двух параллельных попыток прошла одна; окна аккаунтов и освобождение одной попытки проверены.\n";
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    foreach ($workers as $worker) {
        proc_close($worker);
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
