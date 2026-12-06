<?php

use App\Content\EventProjection;
use App\Registration\RegistrationFlags;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужна отдельная база.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'audit_flags_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
$server = null;
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    (new EventProjection($db))->migrate();
    putenv('REGISTRATION_EMPLOYEE_DOMAINS=staff.invalid');
    $flags = new RegistrationFlags($db);
    foreach ([false,true] as $paid) {
        assert(!$flags->allowed('1', 'user@staff.invalid', $paid));
    }
    $server = proc_open([PHP_BINARY,'-S','127.0.0.1:8123','-t',__DIR__.'/fixtures'], [], $pipes);
    for ($i = 0; $i < 40 && !@file_get_contents('http://127.0.0.1:8123/staff-flags.json'); ++$i) {
        usleep(50000);
    }
    putenv('UNLEASH_FEATURES_URL=http://127.0.0.1:8123/staff-flags.json');
    putenv('UNLEASH_CLIENT_TOKEN=test');
    $job = proc_open([PHP_BINARY,dirname(__DIR__).'/bin/registration-flags.php','--once'], [], $pipes);
    assert(proc_close($job) === 0);
    foreach ([false,true] as $paid) {
        assert($flags->allowed('1', 'user@staff.invalid', $paid));
        assert(!$flags->allowed('2', 'user@other.invalid', $paid));
    }
    echo "Штатная загрузка снимка и доступ для двух видов записи проверены.\n";
} finally {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
