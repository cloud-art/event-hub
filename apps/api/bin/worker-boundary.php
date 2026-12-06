<?php

// В промышленном контейнере один цикл очереди. Запрос относится к одному запуску,
// а не к имени сервиса: новый процесс не может подтвердить работу предшественника.
define('WORKER_CONTROL', sys_get_temp_dir().'/eventhub-worker-v1');

function workerBoundary(): void
{
    static $generation, $lock;
    if (getenv('APP_ENV') !== 'prod') {
        return;
    }
    if ($generation === null) {
        if (!is_dir(WORKER_CONTROL) && !mkdir(WORKER_CONTROL, 0700)) {
            exit(74);
        }
        // Готовность и запрос читают поколение только после завершения смены владельца.
        $publication = fopen(WORKER_CONTROL.'/publication', 'c');
        if (!$publication || !flock($publication, LOCK_EX)) {
            exit(74);
        }
        $lock = fopen(WORKER_CONTROL.'/owner', 'c');
        if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
            exit(74);
        }
        if (file_exists(WORKER_CONTROL.'/request')
            && (@file_get_contents(WORKER_CONTROL.'/ack') !== file_get_contents(WORKER_CONTROL.'/request')
                || !unlink(WORKER_CONTROL.'/request'))) {
            exit(74);
        }
        if (file_exists(WORKER_CONTROL.'/ack') && !unlink(WORKER_CONTROL.'/ack')) {
            exit(74);
        }
        $generation = bin2hex(random_bytes(16));
        if (file_put_contents(WORKER_CONTROL.'/next', $generation) !== 32
            || !rename(WORKER_CONTROL.'/next', WORKER_CONTROL.'/ready')) {
            exit(74);
        }
        fclose($publication);
    }
    clearstatcache();
    if (!file_exists(WORKER_CONTROL.'/request')) {
        return;
    }
    if (file_get_contents(WORKER_CONTROL.'/request') !== $generation
        || file_put_contents(WORKER_CONTROL.'/ack', $generation) !== 32) {
        exit(74);
    }
    exit(73);
}

if (realpath($_SERVER['SCRIPT_FILENAME']) === __FILE__) {
    $action = $argv[1] ?? '';
    if ($action === 'version') {
        echo "1\n";
        exit;
    }
    if (!in_array($action, ['ready','request'], true)) {
        exit(2);
    }
    $publication = @fopen(WORKER_CONTROL.'/publication', 'r');
    if (!$publication || !flock($publication, LOCK_EX | LOCK_NB)) {
        exit(1);
    }
    $lock = @fopen(WORKER_CONTROL.'/owner', 'r');
    if (!$lock || flock($lock, LOCK_EX | LOCK_NB)) {
        exit(1);
    }
    $generation = @file_get_contents(WORKER_CONTROL.'/ready');
    if (!preg_match('/^[0-9a-f]{32}$/D', $generation ?: '')) {
        exit(1);
    }
    if ($action === 'request') {
        if (file_exists(WORKER_CONTROL.'/request')) {
            if (file_get_contents(WORKER_CONTROL.'/request') !== $generation) {
                exit(1);
            }
        } elseif (file_put_contents(WORKER_CONTROL.'/asking', $generation) !== 32
            || !rename(WORKER_CONTROL.'/asking', WORKER_CONTROL.'/request')) {
            exit(1);
        }
    } elseif (file_exists(WORKER_CONTROL.'/request') || file_exists(WORKER_CONTROL.'/ack')) {
        exit(1);
    }
    echo $generation, "\n";
}
