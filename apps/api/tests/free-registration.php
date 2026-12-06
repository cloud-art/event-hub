<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\FreeRegistration;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'registration_test_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $batch = EventBatch::parse(file_get_contents('http://export:8090/events'));
    $id = 'print-studio';
    $batch[$id]['price'] = '0';
    $batch[$id]['registrationOpensAt'] = '2000-01-01T00:00:00+03:00';
    $batch[$id]['startsAt'] = '2100-01-01T00:00:00+03:00';
    $batch[$id]['hallCapacity'] = 2;
    $batch[$id]['format'] = 'hybrid';
    $projection->import($batch);
    $service = new FreeRegistration($db);
    $register = fn ($key, $people) => $service->register($id, 'booker', $key, $people);
    $person = fn ($i, $mode) => ['name' => "Участник $i", 'email' => "user$i@example.invalid", 'mode' => $mode];
    $counts = fn () => $db->query('SELECT (SELECT count(*) FROM registration_groups), (SELECT count(*) FROM registrations),
        (SELECT count(*) FROM seat_allocations), (SELECT count(*) FROM registration_confirmations),
        (SELECT count(*) FROM seat_commands)')->fetch(PDO::FETCH_NUM);
    $one = [$person(0, 'hall')];
    $group = $register('one', $one);
    assert($register('one', $one) === $group);
    assert($counts() === [1, 1, 1, 1, 1]);
    for ($attempt = 0; $attempt < 2; ++$attempt) {
        try {
            $register('one-seat-left', [$person(1, 'hall'), $person(2, 'hall')]);
            throw new RuntimeException('Группа не должна занимать последнее место частично.');
        } catch (DomainException $error) {
            assert($error->getMessage() === 'insufficient');
            assert($counts() === [1, 1, 1, 1, 1]);
        }
    }
    $people = array_map(fn ($i) => $person($i, $i === 1 ? 'hall' : 'online'), range(1, 10));
    $service->register($id, 'second', 'ten', $people);
    assert($counts() === [2, 11, 11, 11, 2]);
    assert((int) $db->query("SELECT count(*) FROM seat_allocations WHERE mode='hall' AND expires_at IS NULL")->fetchColumn() === 2);
    foreach ([
        ['hall-full', [$person(11, 'online'), $person(12, 'hall')], 'insufficient'],
        ['duplicate-email', [$person(11, 'online'), $person(1, 'online')], 'duplicate'],
        ['repeat-row', [$person(11, 'online'), $person(11, 'hall')], 'duplicate'],
        ['case-insensitive-email', [['name' => 'Повтор', 'email' => 'USER1@EXAMPLE.INVALID', 'mode' => 'online']], 'duplicate'],
        ['one', [$person(11, 'online')], 'key_conflict'],
    ] as [$key, $rows, $reason]) {
        try {
            $register($key, $rows);
            throw new RuntimeException('Ожидался отказ.');
        } catch (DomainException $error) {
            assert($error->getMessage() === $reason);
            assert($counts() === [2, 11, 11, 11, 2]);
        }
    }
    // Ошибка постановки письма возникает после выделения места и создания участника.
    try {
        $service->register($id, 'second', 'over-limit', [$person(20, 'online')]);
        throw new RuntimeException('Общий лимит не применён.');
    } catch (DomainException $error) {
        assert($error->getMessage() === 'group_limit' && $counts() === [2, 11, 11, 11, 2]);
    }
    $db->exec('ALTER TABLE registration_confirmations ADD CHECK (false) NOT VALID');
    try {
        $register('mail-error', [$person(11, 'online')]);
        throw new RuntimeException('Ожидалась ошибка БД.');
    } catch (PDOException $error) {
        assert($error->getCode() === '23514' && $counts() === [2, 11, 11, 11, 2]);
    }
    $batch[$id]['published'] = false;
    $projection->import($batch);
    assert($register('one', $one) === $group);
    try {
        $register('closed', [$person(12, 'online')]);
        throw new RuntimeException('Ожидался отказ после снятия публикации.');
    } catch (DomainException $error) {
        assert($error->getMessage() === 'registration_closed');
    }
    echo "Группа, места и задания на письма сохраняются и откатываются вместе.\n";
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
    $db->exec("DROP SCHEMA $schema CASCADE");
}
