<?php

// Базовый фоновый процесс LoopCommand (refactor-api-service-foundation 2.2): ожидание недоступной БД
// с одной строкой причины, продолжение после появления БД и после потери соединения, завершение
// по SIGTERM, граница поколения workerBoundary() в APP_ENV=prod (как в приёмке выпуска без перерыва).
require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$dsn = (string) getenv('DB_DSN');
assert(preg_match('/dbname=([a-z0-9_]+)/', $dsn, $match) === 1);
$late = $match[1].'_late';
$lateDsn = str_replace('dbname='.$match[1], 'dbname='.$late, $dsn);
$admin = new PDO($dsn, (string) getenv('DB_USER'), (string) getenv('DB_PASSWORD'));
$api = dirname(__DIR__);
$helper = $api.'/bin/worker-boundary.php';

/**
 * @param array<string, string> $env
 * @return array{resource, string}
 */
function worker(array $env): array
{
    global $api;
    $dir = sys_get_temp_dir().'/loop-'.bin2hex(random_bytes(6));
    mkdir($dir);
    $base = array_diff_key(getenv(), array_flip(['APP_ENV', 'PGOPTIONS']));
    $process = proc_open(
        [PHP_BINARY, '-d', "sys_temp_dir=$dir", $api.'/tests/fixtures/loop-worker.php'],
        [0 => ['file', '/dev/null', 'r'], 1 => ['file', "$dir/out", 'w'], 2 => ['file', "$dir/err", 'w']],
        $pipes,
        $dir,
        [...$base, 'PGAPPNAME' => 'loop-probe', ...$env],
    );
    assert(is_resource($process));
    return [$process, $dir];
}

function until(callable $condition, float $seconds): bool
{
    $deadline = microtime(true) + $seconds;
    while (microtime(true) < $deadline) {
        clearstatcache();
        if ($condition()) {
            return true;
        }
        usleep(20000);
    }
    return false;
}

/**
 * @return list<string>
 */
function lines(string $file): array
{
    return array_values(array_filter(explode("\n", (string) @file_get_contents($file))));
}

/**
 * @param resource $process
 * @return array{bool, int, int}
 */
function finished($process, float $seconds): array
{
    $status = proc_get_status($process);
    until(function () use ($process, &$status) {
        $status = proc_get_status($process);
        return !$status['running'];
    }, $seconds);
    if ($status['running']) {
        proc_terminate($process, 9);
        throw new RuntimeException('Фоновый процесс не завершился.');
    }
    proc_close($process);
    return [$status['signaled'], $status['termsig'], $status['exitcode']];
}

/**
 * @return array{int, string}
 */
function boundary(string $dir, string $action): array
{
    global $helper;
    $process = proc_open([PHP_BINARY, '-d', "sys_temp_dir=$dir", $helper, $action], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, [...getenv(), 'APP_ENV' => 'prod']);
    assert(is_resource($process));
    $out = (string) stream_get_contents($pipes[1]);
    return [proc_close($process), trim($out)];
}

$processes = [];
try {
    // 1. БД ещё нет: процесс ждёт, пишет одну строку причины без параметров подключения.
    [$p, $dir] = $processes[] = worker(['DB_DSN' => $lateDsn]);
    sleep(4);
    assert(proc_get_status($p)['running'] && !is_file("$dir/step-1"));
    $reason = lines("$dir/err");
    assert(count($reason) === 1, 'Ожидалась одна строка причины: '.implode(' | ', $reason));
    assert(preg_match('/\(SQLSTATE [0-9A-Z]{5}\)/', $reason[0]) === 1 && str_contains($reason[0], 'Ожидание БД'), $reason[0]);
    assert(!str_contains($reason[0], $late) && !str_contains($reason[0], 'host='));

    // 2. БД появилась: цикл продолжается, повторных строк причины нет.
    $admin->exec("CREATE DATABASE $late");
    assert(until(fn () => is_file("$dir/step-2"), 40), 'Процесс не продолжил работу после появления БД.');
    assert(count(lines("$dir/err")) === 1);

    // 3. Соединение потеряно во время работы: одна новая строка причины и продолжение с новым соединением.
    $admin->query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$late' AND application_name='loop-probe'");
    $steps = count(glob("$dir/step-*"));
    assert(until(fn () => count(glob("$dir/step-*")) >= $steps + 2, 40), 'Процесс не восстановил соединение.');
    $reason = lines("$dir/err");
    assert(count($reason) === 2 && preg_match('/потеряно \(SQLSTATE [0-9A-Z]{5}\)/u', $reason[1]) === 1, implode(' | ', $reason));
    echo $reason[0], "\n", $reason[1], "\n";

    // 4. SIGTERM в простое: процесс завершается сразу.
    proc_terminate($p, 15);
    [$signaled, $signal] = finished($p, 3);
    assert($signaled && $signal === 15);
    array_pop($processes);

    // 5. SIGTERM во время ожидания БД.
    [$p, $dir] = $processes[] = worker(['DB_DSN' => $lateDsn.'_missing']);
    assert(until(fn () => lines("$dir/err") !== [], 5));
    proc_terminate($p, 15);
    [$signaled, $signal] = finished($p, 3);
    assert($signaled && $signal === 15);
    array_pop($processes);

    // 6. APP_ENV=prod: запрос выпуска во время шага останавливает процесс после завершения шага (код 73),
    // подтверждение совпадает с поколением, повторного шага нет.
    $admin->exec('DROP TABLE IF EXISTS loop_probe');
    [$p, $dir] = $processes[] = worker(['DB_DSN' => $dsn, 'APP_ENV' => 'prod']);
    touch("$dir/block");
    assert(until(fn () => is_file("$dir/busy"), 10));
    [$code, $generation] = boundary($dir, 'ready');
    assert($code === 0 && preg_match('/^[0-9a-f]{32}$/D', $generation) === 1);
    assert(boundary($dir, 'request') === [0, $generation]);
    usleep(300000);
    assert(proc_get_status($p)['running'] && !is_file("$dir/eventhub-worker-v1/ack"));
    touch("$dir/finish");
    [$signaled, , $code] = finished($p, 5);
    assert(!$signaled && $code === 73);
    assert(file_get_contents("$dir/eventhub-worker-v1/ack") === $generation);
    assert(is_file("$dir/step-1") && !is_file("$dir/step-2"));
    assert((int) $admin->query('SELECT count(*) FROM loop_probe')->fetchColumn() === 1);
    array_pop($processes);

    // 7. APP_ENV=prod: запрос выпуска во время ожидания БД останавливает процесс без шага.
    [$p, $dir] = $processes[] = worker(['DB_DSN' => $lateDsn.'_missing', 'APP_ENV' => 'prod']);
    assert(until(fn () => lines("$dir/err") !== [] && is_file("$dir/eventhub-worker-v1/ready"), 5));
    [$code, $generation] = boundary($dir, 'ready');
    assert($code === 0 && boundary($dir, 'request') === [0, $generation]);
    [$signaled, , $code] = finished($p, 5);
    assert(!$signaled && $code === 73 && file_get_contents("$dir/eventhub-worker-v1/ack") === $generation);
    array_pop($processes);
} finally {
    foreach ($processes as [$process]) {
        proc_terminate($process, 9);
        proc_close($process);
    }
    $admin->exec("DROP DATABASE IF EXISTS $late WITH (FORCE)");
}
echo "loop-command: ok\n";
