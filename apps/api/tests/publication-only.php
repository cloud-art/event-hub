<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Content\ImportStatusController;
use App\Registration\PaidHold;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужна отдельная база.');
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$schema = 'publication_'.bin2hex(random_bytes(6));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema");
    $projection = new EventProjection($db);
    $projection->migrate();
    $card = ['id' => 'session','title' => 'Встреча','startsAt' => '2100-01-01T10:00:00+00:00','timezone' => 'UTC',
        'registrationOpensAt' => '2000-01-01T10:00:00+00:00','city' => 'Москва','venue' => 'Зал','published' => true,
        'price' => '125.00','format' => 'onsite','hallCapacity' => 1,'program' => [],'speakers' => [],'description' => 'Описание'];
    $import = fn ($rows) => $projection->import(EventBatch::parse(json_encode($rows, JSON_THROW_ON_ERROR)));
    $status = new ImportStatusController();
    putenv('BITRIX_STATUS_TOKEN=test-status');
    $read = fn () => json_decode($status->read(Request::create('/', server:['HTTP_AUTHORIZATION' => 'Bearer test-status']), 'session')->getContent(), true)['revision'];
    assert($read() === null && $status->read(Request::create('/'), 'session')->getStatusCode() === 403);
    $card['contentRevision'] = hash('sha256', '125.00');
    $import([$card]);
    assert($read() === $card['contentRevision'] && !isset($projection->find('session')['contentRevision']));
    $hold = (new PaidHold($db))->reserve('session', '1', 'test', [['name' => 'Коллега','email' => 'person@example.invalid','mode' => 'hall']]);
    $oldRevision = $card['contentRevision'];
    $card['contentRevision'] = hash('sha256', '0');
    assert($read() === $oldRevision);
    $db->exec("ALTER TABLE events ADD CHECK (id<>'rejected')");
    try {
        $import([['price' => '0'] + $card,['id' => 'rejected'] + $card]);
        throw new RuntimeException('Ожидался откат импорта.');
    } catch (PDOException $error) {
        assert($error->getCode() === '23514' && $read() === $oldRevision);
    }
    $import([['price' => '0'] + $card]);
    assert($read() === $card['contentRevision']);
    foreach ([['price' => '125.001'],['format' => 'ошибка']] as $invalid) {
        try {
            $import([['id' => 'other'] + $card,$invalid + $card]);
            throw new RuntimeException('Неверная партия принята.');
        } catch (UnexpectedValueException) {
        }
    }
    assert($projection->find('other') === null && $projection->find('session')['price'] === '0');
    $marker = ['published' => false,'publicationOnly' => true];
    $strict = fn ($rows) => EventBatch::parse(json_encode($rows, JSON_THROW_ON_ERROR), fullBitrix: true);
    $valid = ['organizerId' => null, 'assignmentVersion' => 1, 'price' => '0'] + $card;
    $bad = ['id' => 'other', 'published' => false] + $valid;
    foreach ([$bad, ['id' => 'other', 'contentRevision' => $oldRevision] + $marker + ['organizerId' => null, 'assignmentVersion' => 1]] as $shape) {
        foreach (['organizerId' => [false,''], 'assignmentVersion' => [null,0,-1,'1',2], 'contentRevision' => [null,'bad']] as $key => $values) {
            $missing = $shape;
            unset($missing[$key]);
            foreach ([$missing, ...array_map(fn ($value) => [$key => $value] + $shape, $values)] as $invalid) {
                try {
                    $projection->import($strict([$valid, $invalid]), 'now');
                    throw new RuntimeException("Полный снимок принят с ошибкой в $key.");
                } catch (UnexpectedValueException) {
                    assert($projection->find('other') === null && $read() === $card['contentRevision']);
                }
            }
        }
    }
    assert($strict([]) === [] && count($strict([$valid])) === 1);
    $draft = ['published' => false] + $card;
    unset($draft['contentRevision']);
    assert(count(EventBatch::parse(json_encode([$draft]))) === 1);
    assert($projection->import($strict([$valid]), 'now'));
    assert(!$projection->import($strict([['contentRevision' => $oldRevision, 'published' => false] + $valid]), 'now'));
    assert($read() === $card['contentRevision'] && is_array($projection->find('session')));
    assert($projection->import($strict([]), 'now'));
    assert($db->query('SELECT checked_at IS NULL FROM organizer_source')->fetchColumn());
    assert(!(int)$db->query('SELECT count(*) FROM organizer_assignments')->fetchColumn());
    foreach ([$marker, ['contentRevision' => null] + $marker, ['contentRevision' => 'bad'] + $marker] as $invalid) {
        try {
            $import([['id' => 'other'] + $card, ['id' => 'session'] + $invalid]);
            throw new RuntimeException('Принято снятие без достоверной версии.');
        } catch (UnexpectedValueException) {
            assert($read() === $card['contentRevision'] && $projection->find('session')['price'] === '0');
            assert($projection->find('other') === null);
        }
    }
    $marker['contentRevision'] = hash('sha256', 'withdraw');
    $import([['id' => 'draft'] + $marker,['id' => 'session'] + $marker,['id' => 'other'] + $card]);
    assert($projection->find('draft') === null && $projection->find('session') === 'gone' && $projection->find('other')['title'] === 'Встреча');
    assert($read() === $marker['contentRevision']);
    assert($db->query("SELECT content->>'title' FROM events WHERE id='session'")->fetchColumn() === 'Встреча');
    $saved = $db->prepare('SELECT unit_price=125 FROM paid_hold_requests WHERE hold_id=?');
    $saved->execute([$hold]);
    assert($saved->fetchColumn());
    echo "Невалидная партия отклонена целиком, цена брони и снятая карточка сохранены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
