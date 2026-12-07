<?php

// Команды bin на ожидаемых и ошибочных входах (clean-api-code-quality 2.2,
// complete-delivery-readiness 2.5). Нужна отдельная пустая БД и экспорт export:8090.
require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная пустая БД, экспорт export:8090 и включённые assertions.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$base = array_diff_key(getenv(), array_flip(['APP_ENV', 'CONTENT_SOURCE', 'GATEWAY_SECRET', 'GATEWAY_URL', 'PGOPTIONS']));

/**
 * @param list<string> $args
 * @param array<string, string> $env
 * @return array{int, string, string}
 */
function command(array $args, array $env = [], int $seconds = 30): array
{
    global $base;
    $script = array_shift($args);
    $binary = str_ends_with($script, '.sh') ? ['sh'] : [PHP_BINARY];
    $process = proc_open(
        [...$binary, dirname(__DIR__).'/bin/'.$script, ...$args],
        [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $pipes,
        dirname(__DIR__),
        [...$base, ...$env],
    );
    assert(is_resource($process));
    $deadline = microtime(true) + $seconds;
    while (proc_get_status($process)['running']) {
        if (microtime(true) > $deadline) {
            proc_terminate($process, 9);
            throw new RuntimeException("bin/$script не завершилась за $seconds с.");
        }
        usleep(20000);
    }
    $status = proc_get_status($process);
    $out = (string) stream_get_contents($pipes[1]);
    $err = (string) stream_get_contents($pipes[2]);
    proc_close($process);
    return [$status['exitcode'], $out, $err];
}
$count = fn (string $sql) => $db->query($sql)->fetchColumn();

// prod-migrate.php: пустая БД, повтор без изменений, отказ при изменённой применённой миграции.
assert(command(['prod-migrate.php'])[0] === 0);
$migrations = count(glob(dirname(__DIR__).'/migrations/*.sql') ?: []);
assert($count('SELECT count(*) FROM applied_migrations') === $migrations);
assert(command(['prod-migrate.php'])[0] === 0);
$db->exec("UPDATE applied_migrations SET digest='changed' WHERE name='001_events.sql'");
// Необработанное исключение CLI печатает в stdout.
[$code, $out, $err] = command(['prod-migrate.php']);
assert($code !== 0 && str_contains($out.$err, 'Изменилась применённая миграция 001_events.sql'));
$db->exec("UPDATE applied_migrations SET digest='".hash_file('sha256', dirname(__DIR__).'/migrations/001_events.sql')."' WHERE name='001_events.sql'");

// sync.php: только CONTENT_SOURCE=bitrix; ошибка источника не меняет принятую партию.
[$code, , $err] = command(['sync.php']);
assert($code === 1 && str_contains($err, 'Ошибка синхронизации'));
assert($count('SELECT count(*) FROM events') === 0);
[$code, $out] = command(['sync.php'], ['CONTENT_SOURCE' => 'bitrix']);
assert($code === 0 && $out === "Импортировано мероприятий: 3\n");
assert($count('SELECT count(*) FROM events WHERE published') === 2);
[$code, $out] = command(['sync.php', '--clock'], ['CONTENT_SOURCE' => 'bitrix']);
assert($code === 0 && count(explode('|', $out)) === 3);
[$code, , $err] = command(['sync.php'], ['CONTENT_SOURCE' => 'bitrix', 'BITRIX_EXPORT_URL' => 'http://export:8090/missing']);
assert($code === 1 && str_contains($err, 'чтение источника'));
[$code, , $err] = command(['sync.php'], ['CONTENT_SOURCE' => 'bitrix']);
assert($code === 3 && str_contains($err, 'не новее'));
assert($count('SELECT count(*) FROM events WHERE published') === 2);

// prepare.php: временный источник только в локальном режиме (отдельная схема).
$db->exec('CREATE SCHEMA prepare_check');
[$code, , $err] = command(['prepare.php'], ['PGOPTIONS' => '-c search_path=prepare_check', 'CONTENT_SOURCE' => 'bitrix']);
assert($code === 1 && str_contains($err, 'Временный источник разрешён только в локальном режиме'));
[$code, $out] = command(['prepare.php'], ['PGOPTIONS' => '-c search_path=prepare_check', 'APP_ENV' => 'local', 'CONTENT_SOURCE' => 'mock']);
assert($code === 0 && $out === "Импортировано мероприятий: 3\n");
assert($count('SELECT count(*) FROM prepare_check.events WHERE published') === 2);

// staff-role.php: неверные аргументы не меняют роли.
foreach ([[], ['grant', '0', 'admin'], ['grant', '1', 'owner'], ['remove', '1', 'admin']] as $args) {
    [$code, , $err] = command(['staff-role.php', ...$args]);
    assert($code === 2 && str_contains($err, 'grant|revoke'));
}
assert($count('SELECT count(*) FROM staff_roles') === 0);
$staff = (string) $count("INSERT INTO accounts(email,password_hash,verified_at) VALUES ('staff@example.invalid','-',now()) RETURNING id");
assert(command(['staff-role.php', 'grant', '999999', 'organizer'])[0] !== 0);
assert(command(['staff-role.php', 'grant', $staff, 'organizer'])[0] === 0);
assert(command(['staff-role.php', 'grant', $staff, 'organizer'])[0] === 0);
assert($count("SELECT count(*) FROM staff_roles WHERE account_id=$staff AND role='organizer'") === 1);
assert(command(['staff-role.php', 'revoke', $staff, 'organizer'])[0] === 0);
assert($count('SELECT count(*) FROM staff_roles') === 0);

// bitrix-staff-link.php и resolve-registration-owner.php: формат и отсутствующие объекты.
foreach ([[], ['link', 'x', '1'], ['bind', '1', '1']] as $args) {
    assert(command(['bitrix-staff-link.php', ...$args])[0] === 2);
}
[$code, , $err] = command(['bitrix-staff-link.php', 'link', '5', '999']);
assert($code === 1 && str_contains($err, 'Привязка не изменена'));
foreach ([[], ['not-a-uuid', '1'], ['00000000-0000-0000-0000-000000000000', '0']] as $args) {
    assert(command(['resolve-registration-owner.php', ...$args])[0] === 2);
}
[$code, , $err] = command(['resolve-registration-owner.php', '00000000-0000-0000-0000-000000000000', '1']);
assert($code === 1 && str_contains($err, 'Принадлежность записи не изменена'));

// payment-review.php: аргументы, пустая очередь, отключённые уведомления.
foreach ([[], ['send'], ['list', 'extra']] as $args) {
    assert(command(['payment-review.php', ...$args])[0] === 2);
}
assert(command(['payment-review.php', 'list'])[0] === 0);
assert(command(['payment-review.php', 'notify'], ['PAYMENT_REVIEW_EMAIL' => ''])[0] === 0);

// historical-payment-review.php: аргументы и обязательный шлюз до обращения к БД.
foreach ([[], ['apply'], ['report', 'extra']] as $args) {
    [$code, , $err] = command(['historical-payment-review.php', ...$args]);
    assert($code === 2 && str_contains($err, 'Использование'));
}
[$code, , $err] = command(['historical-payment-review.php', 'report']);
assert($code === 2 && str_contains($err, 'Нужны адрес и секрет'));

// Фоновые обработчики: без секрета шлюза не стартуют; participant-exports --once на пустой очереди.
foreach (['payment-reconciliation.php', 'payment-refunds.php'] as $worker) {
    [$code, $out, $err] = command([$worker]);
    assert($code !== 0 && str_contains($out.$err, 'Не задан GATEWAY_SECRET'));
}
assert(command(['participant-exports.php', '--once'])[0] === 0);
[$code, , $err] = command(['registration-flags.php', '--once'], ['UNLEASH_FEATURES_URL' => 'http://127.0.0.1:1/api/client/features']);
assert($code === 1 && str_contains($err, 'Последний снимок сохранён'));

// worker-boundary.php: версия протокола и отказ без работающего обработчика.
assert(command(['worker-boundary.php', 'version']) === [0, "1\n", '']);
assert(command(['worker-boundary.php', 'other'])[0] === 2);
assert(command(['worker-boundary.php', 'ready'])[0] === 1);

// start.sh: временный источник вне локального режима не запускает API.
[$code, , $err] = command(['start.sh'], ['CONTENT_SOURCE' => 'mock']);
assert($code === 1 && str_contains($err, 'Временный источник разрешён только в локальном режиме'));
echo "Команды bin: ожидаемые и ошибочные входы проверены.\n";
