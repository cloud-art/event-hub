<?php

use App\Registration\RegistrationFlags;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db->exec('CREATE TEMP TABLE registration_flag_snapshot (singleton boolean PRIMARY KEY, config jsonb NOT NULL)');
$flags = new RegistrationFlags($db);
$read = fn () => $db->query('SELECT config FROM registration_flag_snapshot')->fetchColumn();
$dir = sys_get_temp_dir().'/flags_'.bin2hex(random_bytes(6));
mkdir($dir);
$file = $dir.'/features.json';
$server = null;
$pipes = [];
try {
    copy(__DIR__.'/fixtures/staff-flags.json', $file);
    $server = proc_open([PHP_BINARY, '-S', '127.0.0.1:0', '-t', $dir], [2 => ['pipe', 'w']], $pipes);
    stream_set_timeout($pipes[2], 5);
    if (!preg_match('~http://127\.0\.0\.1:\d+~', (string) fgets($pipes[2]), $address)) {
        throw new RuntimeException('Не удалось запустить HTTP-сервер фикстуры');
    }
    $sync = fn () => $flags->sync($address[0].'/features.json', 'test');
    $sync();
    $working = $read();
    putenv('REGISTRATION_EMPLOYEE_DOMAINS=staff.invalid');
    foreach (['{"features":{}}', '{"features":[null]}', '{"features":[{"enabled":true,"strategies":[]}]}',
        '{"features":[{"name":"x","enabled":"false","strategies":[]}]}', '{"features":[{"name":"x","enabled":true}]}',
        '{"features":[{"name":"x","enabled":true,"strategies":{}}]}',
        '{"features":[{"name":"x","enabled":true,"strategies":[{}]}]}',
        '{"features":[{"name":"x","enabled":true,"strategies":[{"name":"default","parameters":[]}]}]}',
        '{"features":[{"name":"x","enabled":true,"strategies":[{"name":"default","constraints":[{}]}]}]}',
    ] as $invalid) {
        file_put_contents($file, $invalid);
        try {
            $sync();
            throw new RuntimeException('Принят повреждённый снимок: '.$invalid);
        } catch (UnexpectedValueException) {
            assert($read() === $working);
        }
    }
    foreach ([false, true] as $paid) {
        assert($flags->allowed('1', 'user@staff.invalid', $paid));
        assert(!$flags->allowed('1', 'user@other.invalid', $paid));
    }
    file_put_contents($file, '{"version":1,"segments":null,"features":[
        {"name":"free-registration-public","enabled":true,"strategies":[{"name":"default"}]},
        {"name":"paid-registration-public","enabled":true,"variants":null,"impressionData":null,
         "strategies":[{"name":"default","parameters":null,"constraints":null,"segments":null,"variants":null}]}]}');
    $sync();
    foreach ([false, true] as $paid) {
        assert($flags->allowed('1', 'user@other.invalid', $paid));
    }
    file_put_contents($file, '{"features":[]}');
    $sync();
    assert(json_decode($read(), true) === ['features' => []]);
} finally {
    if (is_resource($server)) {
        proc_terminate($server);
        fclose($pipes[2]);
        proc_close($server);
    }
    unlink($file);
    rmdir($dir);
}
