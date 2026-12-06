<?php

use App\Content\EventProjection;
use App\Registration\FreeRegistration;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    exit(2);
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'owner_migration_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    foreach (glob(dirname(__DIR__).'/migrations/*.sql') as $file) {
        if ((int)basename($file) >= 32) {
            break;
        }
        $db->exec(file_get_contents($file));
    }
    $insert = $db->prepare("INSERT INTO accounts(email,password_hash,verified_at) VALUES(?,'-',now()) RETURNING id");
    foreach (['One','Two','TWO'] as $name) {
        $insert->execute(["$name@example.invalid"]);
        $ids[$name] = $insert->fetchColumn();
    }
    $projection = new EventProjection($db);
    foreach (['One' => 'oNE','Two' => 'Two','ambiguous' => 'tWo'] as $event => $address) {
        $projection->import([['id' => $event,'published' => true,'format' => 'online','price' => '0',
            'registrationOpensAt' => '2000-01-01T12:00:00+00:00','startsAt' => '2100-01-01T12:00:00+00:00']]);
        (new FreeRegistration($db))->register($event, 'booker', 'order', [
            ['name' => 'Участник','email' => "$address@EXAMPLE.INVALID",'mode' => 'online']]);
    }
    $projection->migrate();
    $read = fn () => $db->query('SELECT g.event_id,r.participant_account_id FROM registrations r
        JOIN registration_groups g ON g.id=r.group_id ORDER BY g.event_id COLLATE "C"')->fetchAll(PDO::FETCH_KEY_PAIR);
    $expected = ['One' => $ids['One'],'Two' => $ids['Two'],'ambiguous' => null];
    assert($read() === $expected);
    assert((int)$db->query('SELECT count(*) FROM registrations WHERE ownership_disputed')->fetchColumn() === 1);
    $db->exec("UPDATE accounts SET verified_at=NULL WHERE email='TWO@example.invalid'");
    $db->beginTransaction();
    $projection->migrate();
    assert($db->inTransaction());
    $db->rollBack();
    assert($read() === $expected);
    $db->exec("DROP INDEX pending_confirmation_delivery;
        DROP TRIGGER notify_event_change ON events;
        DROP FUNCTION notify_event_change();
        CREATE FUNCTION notify_event_change() RETURNS integer LANGUAGE sql AS 'SELECT 1'");
    foreach ([false, true] as $nested) {
        if ($nested) {
            $db->beginTransaction();
            $db->exec('CREATE TABLE caller_marker (id integer)');
        }
        try {
            $projection->migrate();
            throw new RuntimeException('Ожидалась ошибка несовместимого типа функции.');
        } catch (PDOException $error) {
            assert($error->getCode() === '42P13');
        }
        assert($db->inTransaction() === $nested);
        assert($db->query("SELECT to_regclass('pending_confirmation_delivery') IS NULL")->fetchColumn());
        if ($nested) {
            assert($db->query("SELECT to_regclass('caller_marker') IS NOT NULL")->fetchColumn());
            $db->rollBack();
        }
    }
    echo "Перенос прав и повторная миграция без автоматического разрешения спора проверены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
