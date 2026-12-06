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
    $import([['id' => 'draft'] + $marker,['id' => 'session'] + $marker,['id' => 'other'] + $card]);
    assert($projection->find('draft') === null && $projection->find('session') === 'gone' && $projection->find('other')['title'] === 'Встреча');
    assert($db->query("SELECT content->>'title' FROM events WHERE id='session'")->fetchColumn() === 'Встреча');
    $saved = $db->prepare('SELECT unit_price=125 FROM paid_hold_requests WHERE hold_id=?');
    $saved->execute([$hold]);
    assert($saved->fetchColumn());
    echo "Невалидная партия отклонена целиком, цена брони и снятая карточка сохранены.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
